import { chainDisplayName } from "@/lib/chain-display";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deriveBoxOpenings, type MovementRow } from "@/lib/usage-records";
import { z } from "zod";
import { normalizeCardDisplay } from "@/lib/card-display";
import { normalizeProfileSettings } from "@/lib/profile-settings";
import { profileSeesChain } from "@/lib/profile-scope";
import { recordAiFeedback } from "@/lib/server/ai-feedback-service";
import { DEFAULT_DISTANCE_BANDS_KM, validBands } from "@/lib/geo";
import { manualPurchaseSchema, type ManualPurchaseInput } from "@/lib/purchase-input";
import { chainLogoUrl } from "@/lib/chain-logo";
import { isCondKind, isCondState, sanitizePurchaseParams, type CondKind, type CondState } from "@/lib/chain-conditions";
import { isAnnounceTarget, isRequirementLogic, isStoreKind, normalizeAnnounceMethods, normalizeRequirementTags, sanitizeRequirementDetails } from "@/lib/lottery-taxonomy";
import { buildLotteryPayload } from "@/lib/lottery-payload";
import { SELECT_STORE_PLACEHOLDER } from "@/lib/applied-store";
import { isDummyStoreName, storeKey } from "@/lib/store-name";
import { ONLINE_STORE_NAME, isOnlineStore, isOnlineStoreName } from "@/lib/store-online";
import { ackCautions, pruneCautionsOnEdit, type EditSnapshot } from "@/lib/live-cautions";
import { normalizeCautions, type Caution } from "@/lib/collector/attention";
import { findDuplicates } from "@/lib/lottery-match";
import { canGroupLotteries } from "@/lib/lottery-group";
import { loadMasterEntries, resolveMasterAndLearn } from "@/lib/server/master-identity/alias-service";
import { validateLink } from "@/lib/profile-link";
import { dbToFlex, lotteryInputSchema, validateMultiMode, type LotteryInput } from "@/lib/lottery-input";
import { nextFormColumns, type FormDecl, type FormSource } from "@/lib/lottery-form";
import type { Database, Json } from "@/types/database";
import type {
  AppData,
  BoxShrinkHint,
  EventState,
  FulfillmentStatus,
  ItemUnit,
  Lottery,
  LotteryGroupProposal,
  MultiMode,
  ProductKind,
  ProfileColor,
  ShrinkState,
  ResultStatus,
} from "@/types/domain";

/**
 * 抽選まわりのDB操作。Server Action から呼ぶ薄い層で、結合テストからも直接呼べるよう
 * 認証済み（RLS適用）の SupabaseClient を引数に取る。service_role は使わない。
 */
export type Db = SupabaseClient<Database>;
export type ServiceResult<T = void> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): ServiceResult<T> => ({ ok: true, value });
const fail = (error: string): ServiceResult<never> => ({ ok: false, error });

interface PgError {
  code?: string;
  message: string;
}

export function mapDbError(e: PgError): string {
  switch (e.code) {
    case "23505":
      return "同じ内容のデータが既に登録されています";
    case "23503":
      return "参照先が存在しない、または他の世帯のデータです";
    case "23514":
      if (e.message.includes("fulfillment_status") || e.message.includes("already purchased")) return "購入済みの応募の結果は変更できません";
      if (e.message.includes("only one item can win")) return "この抽選は当選できる商品が1つまでです";
      if (e.message.includes("insufficient box stock")) return "BOXの所有数が足りません（売却・開封・数量の変更が所有数を超えています）";
      if (e.message.includes("append-only")) return "在庫の履歴は変更できません";
      if (e.message.includes("cost quantity exceeds")) return "この購入分の原価は既に他の売却に使われています（数量を超えています）";
      if (e.message.includes("single lottery") || e.message.includes("multi lottery")) return "抽選方式と商品数が一致していません";
      return "入力値が制約に違反しています";
    case "22023":
      if (e.message.includes("selected item")) return "応募時に選んだ商品のみ結果を登録できます";
      return "当選した応募のみ操作できます";
    case "P0002":
      return "対象のデータが見つかりません";
    case "42501":
      return "この操作は許可されていません";
    default:
      console.error("lottery service error", e.code);
      return "保存に失敗しました。時間をおいて再度お試しください";
  }
}

const uuid = z.uuid();
const nowIso = () => new Date().toISOString();

// ------------------------------------------------------------------ サブユーザーの対象系列（更新処理側の制限）
/**
 * 操作するプロフィールがサブで、その系列が対象外なら、拒否メッセージを返す（メインは常に null）。
 * 画面で非表示にするだけでなく、更新処理でも同じ判定をする（系列の別名＝統合前の名前も同じ系列として扱う）。
 * 対象系列が未設定のサブは、すべての系列が対象外。
 */
export async function subScopeError(db: Db, actor: string | null, chainId: string | null | undefined): Promise<string | null> {
  if (!actor || !chainId) return null;
  const { data: prof } = await db.from("profiles").select("kind").eq("id", actor).maybeSingle();
  if (prof?.kind !== "sub") return null;
  const [{ data: rules }, { data: chains }, { data: aliases }] = await Promise.all([
    db.from("profile_target_rules").select("chain_id,store_id,mode").eq("profile_id", actor),
    db.from("chains").select("id,name"),
    db.from("chain_aliases").select("chain_id,alias"),
  ]);
  const allowed = (rules ?? []).filter((r) => r.mode === "allow" && r.store_id === null).map((r) => r.chain_id);
  const lite = (chains ?? []).map((c) => ({ id: c.id, name: c.name, aliases: (aliases ?? []).filter((a) => a.chain_id === c.id).map((a) => a.alias) }));
  return profileSeesChain({ kind: "sub", allowedChainIds: allowed }, lite, chainId) ? null : "このユーザーは対象外の系列の抽選を操作できません";
}

/** 編集前後の比較用: 要確認の注意と、相違の判定に使う項目（応募締切・当選発表・応募方法・受取方法） */
async function readEditSnapshot(db: Db, lotteryId: string): Promise<{ cautions: Caution[]; snap: EditSnapshot } | null> {
  const { data: r } = await db.from("lotteries").select("cautions,apply_deadline_at,apply_deadline_date,result_date,apply_method,receive_method").eq("id", lotteryId).maybeSingle();
  if (!r) return null;
  return {
    cautions: normalizeCautions(r.cautions),
    snap: { applyDeadline: r.apply_deadline_at ?? r.apply_deadline_date, resultDate: r.result_date, applyMethod: r.apply_method, receiveMethod: r.receive_method },
  };
}

/**
 * 要確認を「確認済みにする」（Stage 7N）。現在表示している注意（codes）に解除日時を保存する。
 * 抽選の内容・応募記録には触れない。解除した注意は同じ内容では再表示されず、新しい注意（別のコード・内容が変わったもの）は通常どおり表示される。
 */
export async function acknowledgeCautions(db: Db, lotteryId: string, codes: string[]): Promise<ServiceResult> {
  if (!uuid.safeParse(lotteryId).success || codes.length === 0 || codes.length > 50) return fail("リクエストが不正です");
  const { data: r, error } = await db.from("lotteries").select("cautions").eq("id", lotteryId).maybeSingle();
  if (error || !r) return fail("抽選が見つかりません");
  const cur = (Array.isArray(r.cautions) ? r.cautions : []) as unknown as Caution[];
  const next = ackCautions(cur, codes, new Date().toISOString());
  const { error: e2 } = await db.from("lotteries").update({ cautions: next as unknown as Json }).eq("id", lotteryId);
  if (e2) return fail(mapDbError(e2));
  return ok(undefined);
}

async function chainOfLottery(db: Db, lotteryId: string): Promise<string | null> {
  const { data } = await db.from("lotteries").select("chain_id").eq("id", lotteryId).maybeSingle();
  return data?.chain_id ?? null;
}

/**
 * 応募の記録（当落・購入・受取）の操作者の確認（Stage 6J）。
 *  - 記録は常に応募アカウントの所有プロフィールの行に保存される（操作者の履歴には書き込まない）。操作者が誰でも、所有者は変わらない。
 *  - サブユーザーが操作できるのは自分の記録だけ（他のユーザーの記録は不可）。メインは従来どおり（画面は本人＋紐づくサブの記録だけを出す）。
 */
export async function ownerScopeError(db: Db, actor: string | null, applicationId: string): Promise<string | null> {
  if (!actor) return null;
  const { data: app } = await db.from("applications").select("service_account_id").eq("id", applicationId).maybeSingle();
  if (!app) return null;
  const { data: acc } = await db.from("service_accounts").select("managed_by_profile_id").eq("id", app.service_account_id).maybeSingle();
  const ownerId = acc?.managed_by_profile_id;
  if (!ownerId || ownerId === actor) return null;
  const { data: me } = await db.from("profiles").select("kind").eq("id", actor).maybeSingle();
  if (me?.kind !== "sub") return null;
  return "サブユーザーは自分の記録だけ操作できます";
}

async function applicationAccessError(db: Db, actor: string | null, applicationId: string): Promise<string | null> {
  return (await ownerScopeError(db, actor, applicationId)) ?? (await subScopeError(db, actor, await chainOfApplication(db, applicationId)));
}

async function chainOfApplication(db: Db, applicationId: string): Promise<string | null> {
  const { data } = await db.from("applications").select("lottery_id").eq("id", applicationId).maybeSingle();
  return data ? chainOfLottery(db, data.lottery_id) : null;
}

/** DB の content_box（jsonb）を検証して読む。壊れた値は補正なし(null) */
function parseContentBox(v: unknown): { x: number; y: number; w: number; h: number } | null {
  if (!v || typeof v !== "object") return null;
  const b = v as Record<string, unknown>;
  const n = (k: string) => (typeof b[k] === "number" && Number.isFinite(b[k]) ? (b[k] as number) : null);
  const [x, y, w, h] = [n("x"), n("y"), n("w"), n("h")];
  return x !== null && y !== null && w !== null && h !== null && x >= 0 && y >= 0 && w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** 認証済みユーザーの世帯ID（RLSにより自世帯のみ見える） */
export async function currentHouseholdId(db: Db): Promise<string | null> {
  const { data } = await db.from("households").select("id").maybeSingle();
  return data?.id ?? null;
}

// ------------------------------------------------------------------ 購入記録（開封実績・開封記録）
/**
 * 購入記録（Stage 7K）の元データ。BOXの開封実績は、BOX在庫の履歴（box_movements）の「開封」行から、取り消し済みの操作を除いて導出する。
 * 金額は開封したロットの実際の購入単価（市場相場は使わない）。取得できなくても他のデータは読み込む（未適用の環境では省略）。
 */
async function loadUsage(db: Db, householdId?: string): Promise<Pick<AppData, "boxOpenings" | "boxLotItemIds" | "openingRecords">> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新テーブルは生成型に無い環境でも動かす
  const from = (t: string): any => (db as any).from(t);
  const scope = <T extends { eq: (c: string, v: string) => T }>(q: T): T => (householdId ? q.eq("household_id", householdId) : q);
  const out: Pick<AppData, "boxOpenings" | "boxLotItemIds" | "openingRecords"> = {};
  try {
    const [mv, lots] = await Promise.all([
      scope(from("box_movements").select("id,lot_id,kind,qty,op_id,reverts_op,occurred_at,created_by_profile_id").in("kind", ["open", "adjust"]).order("occurred_at", { ascending: false }).limit(20000)),
      scope(from("box_lots").select("id,product_id,actual_unit_price,store_id,purchase_item_id,archived_at").limit(5000)),
    ]);
    if (!mv.error && !lots.error) {
      type L = { id: string; product_id: string; actual_unit_price: number | null; store_id: string | null; purchase_item_id: string | null; archived_at: string | null };
      out.boxOpenings = deriveBoxOpenings(mv.data as MovementRow[], lots.data as L[]);
      out.boxLotItemIds = (lots.data as L[]).filter((l) => l.purchase_item_id && !l.archived_at).map((l) => l.purchase_item_id as string);
    }
  } catch {
    /* 未適用: BOXの開封実績なし */
  }
  try {
    const r = await scope(from("opening_records").select("id,product_id,label,quantity,unit,opened_on,amount_yen,profile_id,purchase_item_id,note").is("archived_at", null).order("opened_on", { ascending: false }).limit(5000));
    if (!r.error) {
      out.openingRecords = (r.data as Record<string, unknown>[]).map((x) => ({
        id: x.id as string,
        productId: (x.product_id as string | null) ?? null,
        label: (x.label as string) ?? "",
        quantity: x.quantity as number,
        unit: x.unit as "pack" | "set" | "piece",
        openedOn: x.opened_on as string,
        amountYen: (x.amount_yen as number | null) ?? null,
        profileId: (x.profile_id as string | null) ?? null,
        purchaseItemId: (x.purchase_item_id as string | null) ?? null,
        note: (x.note as string) ?? "",
      }));
    }
  } catch {
    /* 未適用 */
  }
  return out;
}

// ------------------------------------------------------------------ 読み込み
/**
 * 後から追加したテーブル（対戦記録・世帯設定）。マイグレーション未適用の環境でも主要な画面を止めないよう、
 * 取得に失敗したら「未設定」(undefined) として扱う。自宅の住所の文字列はここでは読まない（設定画面だけが読む）。
 */
// ---- グループ候補の決定（承認・却下・自動実行。Stage 8F。AIは使わない DB 操作）
export interface ResolveResult {
  status: string;
  groupId: string | null;
  replayed: boolean;
  reason: string | null;
}
/** 提案の決定。asHouseholdId が指定されたときは service_role 専用の入口（自動収集）を使う */
export async function resolveProposal(db: Db, proposalId: string, action: "approve" | "reject" | "auto_apply", note: string | null, actor: string | null, asHouseholdId: string | null = null): Promise<ServiceResult<ResolveResult>> {
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) return fail("リクエストが不正です");
  const a = db as any; // eslint-disable-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に無い
  if (action !== "reject") {
    let proposalQuery = a.from("lottery_group_proposals").select("status,kind,subject_lottery_id,lottery_ids,target_group_id").eq("id", proposalId);
    if (asHouseholdId) proposalQuery = proposalQuery.eq("household_id", asHouseholdId);
    const { data: proposal, error: readError } = await proposalQuery.maybeSingle() as {
      data: { status: string; kind: string; subject_lottery_id: string; lottery_ids: string[]; target_group_id: string | null } | null;
      error: PgError | null;
    };
    if (readError) return fail("提案の応募期間・条件を確認できませんでした。再読み込みしてください");
    if (!proposal) return fail("提案が見つかりません");
    // 処理済みの提案は従来どおりRPCで再実行結果を取得する（グループの変更は起こらない）。
    if (proposal.status === "pending" && (proposal.kind === "new_group" || proposal.kind === "add_to_group")) {
      const check = await validateGroupingMembers(db, [...proposal.lottery_ids, proposal.subject_lottery_id], proposal.target_group_id, asHouseholdId ?? undefined);
      if (!check.ok) return check;
    }
  }
  const { data, error } = asHouseholdId
    ? await a.rpc("resolve_lottery_group_proposal_as", { p_id: proposalId, p_action: action, p_note: note, p_actor: actor, p_household: asHouseholdId })
    : await a.rpc("resolve_lottery_group_proposal_tx", { p_id: proposalId, p_action: action, p_note: note, p_actor: actor });
  if (error) {
    const m = error.message ?? "";
    if (/already belongs/.test(m)) return fail("すでに別のグループに所属している抽選が含まれています。グループ管理で調整してください");
    if (/same chain/.test(m)) return fail("同じ系列の抽選だけをグループにできます");
    if (/not found/.test(m)) return fail("提案が見つかりません");
    return fail(mapDbError(error));
  }
  const r = data as { ok: boolean; status: string; groupId?: string; replayed?: boolean; reason?: string };
  return ok({ status: r.status, groupId: r.groupId ?? null, replayed: !!r.replayed, reason: r.reason ?? null });
}

const DECISION_ERROR: Record<string, string> = {
  members_changed: "対象の抽選が除外・変更されたため、提案は無効になりました",
  group_gone: "追加先のグループが解除されたため、提案は無効になりました",
  already_grouped: "対象の抽選がすでに別のグループに所属しているため、提案は無効になりました",
  separated_before: "以前に手動で分けた組を含むため、提案は無効になりました",
  not_pending: "この提案はすでに処理されています",
};
export async function decideGroupProposal(db: Db, proposalId: string, action: "approve" | "reject", note: string | null, actor: string | null): Promise<ServiceResult<{ status: string; groupId: string | null }>> {
  const r = await resolveProposal(db, proposalId, action, note ? note.slice(0, 500) : null, actor);
  if (!r.ok) return r;
  if (action === "approve" && !["approved", "applied"].includes(r.value.status)) return fail(DECISION_ERROR[r.value.reason ?? r.value.status] ?? "提案を実行できませんでした");
  return ok({ status: r.value.status, groupId: r.value.groupId });
}


/** 承認待ちのグループ候補（画面の一覧用。Stage 8F）。表が無い（未適用）環境・本番では空（読み込みを失敗させない） */
export async function loadPendingGroupProposals(db: Db, householdId?: string): Promise<LotteryGroupProposal[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い
    let q = (db as any).from("lottery_group_proposals").select("id,kind,subject_lottery_id,lottery_ids,target_group_id,confidence,rationale,common,mismatches,missing,evidence,engine,created_at").eq("status", "pending").eq("tier", "suggest").in("kind", ["new_group", "add_to_group"]).order("created_at", { ascending: false }).limit(50);
    if (householdId) q = q.eq("household_id", householdId);
    const { data, error } = await q;
    if (error || !data) return [];
    return (data as { id: string; kind: string; subject_lottery_id: string; lottery_ids: string[]; target_group_id: string | null; confidence: number; rationale: string; common: string[]; mismatches: { field: string; detail: string; severity: string }[]; missing: string[]; evidence: { strongSignals?: string[]; basis?: string[]; sources?: { url?: string; fetchedAt?: string }[] } | null; engine: string; created_at: string }[]).map((p) => ({
      id: p.id, kind: p.kind as "new_group" | "add_to_group", subjectId: p.subject_lottery_id, lotteryIds: p.lottery_ids, targetGroupId: p.target_group_id, confidence: p.confidence, rationale: p.rationale,
      common: Array.isArray(p.common) ? p.common : [],
      mismatches: Array.isArray(p.mismatches) ? p.mismatches.map((m) => ({ field: m.field, detail: m.detail, severity: m.severity as "hard" | "gap" | "soft" })) : [],
      missing: Array.isArray(p.missing) ? p.missing : [], strongSignals: p.evidence?.strongSignals ?? [], basis: Array.isArray(p.evidence?.basis) ? p.evidence!.basis!.slice(0, 12) : undefined,
      sources: Array.isArray(p.evidence?.sources) ? p.evidence!.sources!.filter((x) => x.url).slice(0, 6).map((x) => ({ url: String(x.url), fetchedAt: String(x.fetchedAt ?? "") })) : undefined, engine: p.engine, createdAt: p.created_at,
    }));
  } catch {
    return [];
  }
}


async function loadOptional(db: Db, householdId?: string, lite = false, keepConditions = false): Promise<{ battles: AppData["battles"]; settings: AppData["settings"]; chainAliases: { chain_id: string; alias: string }[]; storeAliases: { store_id: string; alias: string }[]; profileSettings: AppData["profileSettings"]; chainConditions: AppData["chainConditions"]; chainConditionStates: AppData["chainConditionStates"]; lotteryGroups: AppData["lotteryGroups"] }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新テーブルは生成型に無い環境でも動かす
  const from = (t: string): any => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = (db as any).from(t);
    return q;
  };
  const scope = <T extends { eq: (c: string, v: string) => T }>(q: T): T => (householdId ? q.eq("household_id", householdId) : q);
  let battles: AppData["battles"];
  let settings: AppData["settings"];
  let lotteryGroups: AppData["lotteryGroups"];
  let chainAliases: { chain_id: string; alias: string }[] = [];
  let storeAliases: { store_id: string; alias: string }[] = [];
  try {
    const [c, st] = await Promise.all([scope(from("chain_aliases").select("chain_id,alias")), scope(from("store_aliases").select("store_id,alias"))]);
    if (!c.error) chainAliases = c.data;
    if (!st.error) storeAliases = st.data;
  } catch {
    /* 未適用 */
  }
  try {
    if (lite) throw new Error("lite"); // 軽量読み込み（通知ジョブ）では対戦記録を読まない
    const b = await scope(from("battle_records").select("*").is("archived_at", null).order("played_on", { ascending: false }).limit(5000));
    if (!b.error) {
      battles = (b.data as Database["public"]["Tables"]["battle_records"]["Row"][]).map((r) => ({
        id: r.id,
        playedOn: r.played_on,
        profileId: r.profile_id,
        opponentProfileId: (r as unknown as { opponent_profile_id?: string | null }).opponent_profile_id ?? null,
        myDeck: r.my_deck,
        opponent: r.opponent,
        opponentDeck: r.opponent_deck,
        result: r.result as "win" | "lose" | "draw",
        turnOrder: r.turn_order as "first" | "second" | "",
        format: r.format,
        memo: r.memo,
      }));
    }
  } catch {
    /* 未適用 */
  }
  try {
    const r = await scope(from("household_settings").select("home_lat,home_lng,card_display,distance_bands_km,ai_monthly_budget_jpy,auto_ai_enabled,travel_review_needed")).maybeSingle();
    if (!r.error && r.data) {
      settings = {
        homeLat: r.data.home_lat === null ? null : Number(r.data.home_lat),
        homeLng: r.data.home_lng === null ? null : Number(r.data.home_lng),
        cardDisplay: normalizeCardDisplay(r.data.card_display),
        distanceBandsKm: validBands(r.data.distance_bands_km) ? r.data.distance_bands_km : [...DEFAULT_DISTANCE_BANDS_KM],
        aiMonthlyBudgetJpy: typeof r.data.ai_monthly_budget_jpy === "number" ? r.data.ai_monthly_budget_jpy : 3000,
        autoAiEnabled: r.data.auto_ai_enabled !== false,
        travelReviewNeeded: r.data.travel_review_needed === true,
      };
    }
  } catch {
    /* 未適用 */
  }
  let profileSettings: AppData["profileSettings"];
  try {
    const ps = await scope(from("profile_settings").select("profile_id,settings"));
    if (!ps.error) {
      profileSettings = Object.fromEntries((ps.data as { profile_id: string; settings: unknown }[]).map((r) => [r.profile_id, normalizeProfileSettings(r.settings)]));
    }
  } catch {
    /* 未適用 */
  }
  let chainConditions: AppData["chainConditions"];
  let chainConditionStates: AppData["chainConditionStates"];
  try {
    if (lite && !keepConditions) throw new Error("lite"); // 軽量読み込みでは系列条件を読まない（収集側は登録の判定に使うため keepConditions で読む）
    const [cc, cs] = await Promise.all([scope(from("chain_conditions").select("*").is("archived_at", null).order("sort_order")), scope(from("chain_condition_states").select("*"))]);
    if (!cc.error && !cs.error) {
      const rows = cc.data as { id: string; chain_id: string; kind: string; label: string; params: unknown; note: string; join_prev: string; sort_order: number }[];
      chainConditions = rows
        .filter((r) => isCondKind(r.kind))
        .map((r) => ({
          id: r.id, chainId: r.chain_id, kind: r.kind as CondKind, label: r.label, note: r.note, joinPrev: r.join_prev === "or" ? ("or" as const) : ("and" as const), sortOrder: r.sort_order,
          params: r.kind === "purchase" ? sanitizePurchaseParams(r.params) : {},
        }));
      const live = new Set(rows.map((r) => r.id));
      chainConditionStates = (cs.data as { id: string; condition_id: string; profile_id: string; state: string; confirmed_on: string | null; note: string }[])
        .filter((r) => live.has(r.condition_id) && isCondState(r.state))
        .map((r) => ({ id: r.id, conditionId: r.condition_id, profileId: r.profile_id, state: r.state as CondState, confirmedOn: r.confirmed_on, note: r.note }));
    }
  } catch {
    /* 未適用 */
  }
  try {
    // 抽選グループ（解散していないもの）。未適用の環境では取得できなくても、他のデータは読み込む
    // 一時的な失敗（接続など）で、グループだけが欠けた状態にならないよう、1回だけ取り直す
    let g = await scope(from("lottery_bulk_groups").select("id,chain_id,title,origin,basis").is("dissolved_at", null).limit(5000));
    if (g.error) g = await scope(from("lottery_bulk_groups").select("id,chain_id,title,origin,basis").is("dissolved_at", null).limit(5000));
    if (!g.error) {
      lotteryGroups = (g.data as { id: string; chain_id: string | null; title: string; origin: string; basis: unknown }[]).map((r) => ({
        id: r.id,
        chainId: r.chain_id,
        title: r.title ?? "",
        origin: (["bulk_registration", "manual", "save_and_duplicate", "duplicate", "ai"].includes(r.origin) ? r.origin : "manual") as NonNullable<AppData["lotteryGroups"]>[number]["origin"],
        basis: r.basis && typeof r.basis === "object" ? (r.basis as Record<string, unknown>) : {},
      }));
    }
  } catch {
    /* 未適用 */
  }
  return { battles, settings, chainAliases, storeAliases, profileSettings, chainConditions, chainConditionStates, lotteryGroups };
}
function mapLottery(l: Database["public"]["Tables"]["lotteries"]["Row"], items: Database["public"]["Tables"]["lottery_items"]["Row"][]): Lottery {
  return {
    id: l.id,
    groupId: (l as unknown as { bulk_group_id?: string | null }).bulk_group_id ?? undefined,
    campaignId: l.campaign_id ?? undefined,
    chainId: l.chain_id,
    storeId: l.store_id,
    items: items
      .filter((i) => i.lottery_id === l.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((i) => ({ id: i.id, productId: i.product_id, quantity: i.quantity, unit: i.unit as ItemUnit })),
    multiMode: l.multi_mode as MultiMode,
    applyStart: dbToFlex(l.apply_start_precision, l.apply_start_date, l.apply_start_at),
    applyDeadline: dbToFlex(l.apply_deadline_precision, l.apply_deadline_date, l.apply_deadline_at),
    resultDate: dbToFlex(l.result_precision, l.result_date, l.result_at),
    resultEndDate: l.result_end_date ?? undefined,
    procedureStart: dbToFlex(l.procedure_start_precision, l.procedure_start_date, l.procedure_start_at),
    procedureDeadline: dbToFlex(l.procedure_deadline_precision, l.procedure_deadline_date, l.procedure_deadline_at),
    procedureSplit: l.procedure_split,
    receiveStart: dbToFlex(l.receive_start_precision, l.receive_start_date, l.receive_start_at),
    receiveDeadline: dbToFlex(l.receive_deadline_precision, l.receive_deadline_date, l.receive_deadline_at),
    kind: l.lottery_kind as "normal" | "ongoing" | "invite",
    validUntil: l.valid_until_date ?? undefined,
    receiveMethod: l.receive_method as "store" | "shipping" | "either" | "unknown",
    applyMethod: l.apply_method as "web" | "store" | "app" | "serial" | "unknown",
    conditionsText: l.conditions_text,
    verificationText: l.verification_text,
    announcementMethod: l.announcement_method,
    announcementMethods: normalizeAnnounceMethods(l.announcement_methods ?? []),
    announcementTarget: isAnnounceTarget(l.announcement_target) ? l.announcement_target : "unknown",
    announcementInferred: l.announcement_inferred ?? false,
    requirementTags: normalizeRequirementTags(l.requirement_tags ?? []),
    requirementLogic: isRequirementLogic(l.requirement_logic) ? l.requirement_logic : "and",
    requirementDetails: sanitizeRequirementDetails(l.requirement_details),
    announcementUrl: l.announcement_url ?? undefined,
    sourceUrls: l.source_urls,
    eventState: l.event_state as EventState,
    limit: { basis: l.limit_basis as "account" | "person" | "family" | "address" | "unknown", maxCount: l.limit_max_count },
    sourceKind: l.source_kind as "manual" | "x_parse" | "auto" | "import",
    registrationPath: (l.registration_path ?? (l.source_kind === "auto" ? "auto" : "manual")) as "manual" | "manual_ai" | "auto" | "auto_confirmed",
    confirmedAt: l.confirmed_at ?? null,
    isNew: l.is_new,
    memo: l.memo,
    boxShrinkHint: (l.box_shrink_hint ?? null) as BoxShrinkHint | null,
    storeMode: (l.store_mode ?? "fixed") as "fixed" | "select_on_apply" | "none",
    formDecl: ((): import("@/types/domain").Lottery["formDecl"] => {
      const r = l as unknown as { lottery_form?: string | null; lottery_form_source?: string | null };
      return r.lottery_form && r.lottery_form_source ? ({ form: r.lottery_form, source: r.lottery_form_source } as import("@/types/domain").Lottery["formDecl"]) : null;
    })(),
    selectableStores: Array.isArray(l.selectable_stores) ? (l.selectable_stores as { name?: unknown; prefecture?: unknown }[]).flatMap((x) => (typeof x?.name === "string" && x.name ? [{ name: x.name, prefecture: typeof x.prefecture === "string" ? x.prefecture : "" }] : [])) : [],
    createdAt: l.created_at,
    updatedAt: l.updated_at,
    unconfirmedFields: l.unconfirmed_fields ?? [],
    cautions: normalizeCautions(l.cautions),
    confidence: (l.confidence ?? null) as import("@/types/domain").Lottery["confidence"],
    updateHistory: (Array.isArray((l as unknown as { update_history?: unknown }).update_history) ? ((l as unknown as { update_history: Record<string, unknown>[] }).update_history) : []).flatMap((h) => (typeof h?.id === "string" && typeof h?.at === "string" ? [{ id: h.id, at: h.at, summary: Array.isArray(h.summary) ? (h.summary as unknown[]).filter((x): x is string => typeof x === "string") : [], sourceUrl: typeof h.sourceUrl === "string" ? h.sourceUrl : "", official: h.official === true, ...(typeof h.revertedAt === "string" ? { revertedAt: h.revertedAt } : {}) }] : [])),
  };
}

/**
 * loadAppData が lotteries から読む列（mapLottery が使う列だけ）。
 * 読まない列: merged_sources（統合した情報元の元データ。大きい内部データ）・auto_dedupe_key・import_key・exclusion_reason_*・
 * confirmed_by_profile_id・updated_by_profile_id・cautions_updated_at・household_id・archived_at（絞り込みはサーバー側で行う）。
 * 列が無いDB（未適用）で失敗したときは "*" で取り直す（Egress削減E3。表示内容は変えない）。
 */
/**
 * loadAppData が audit_logs から読む列。before_json / after_json（変更前後のJSON）は読まない。
 * 画面（操作履歴）は時刻・プロフィール・種別・操作名しか使わず、before/after を使うのはモック専用の undoDeclineAward だけ（Supabase 経路では未使用）。
 * 読まない場合、AppData.audit の before/after は null になる。
 */
export const AUDIT_APPDATA_COLS = "id,actor_profile_id,occurred_at,entity_type,entity_id,action";

export const LOTTERY_APPDATA_COLS = [
  "id", "bulk_group_id", "campaign_id", "chain_id", "store_id", "multi_mode",
  "apply_start_precision", "apply_start_date", "apply_start_at",
  "apply_deadline_precision", "apply_deadline_date", "apply_deadline_at",
  "result_precision", "result_date", "result_at", "result_end_date",
  "procedure_start_precision", "procedure_start_date", "procedure_start_at",
  "procedure_deadline_precision", "procedure_deadline_date", "procedure_deadline_at", "procedure_split",
  "receive_start_precision", "receive_start_date", "receive_start_at",
  "receive_deadline_precision", "receive_deadline_date", "receive_deadline_at",
  "lottery_kind", "valid_until_date", "receive_method", "apply_method", "conditions_text", "verification_text",
  "announcement_method", "announcement_methods", "announcement_target", "announcement_inferred", "announcement_url",
  "requirement_tags", "requirement_logic", "requirement_details", "source_urls", "event_state",
  "limit_basis", "limit_max_count", "source_kind", "registration_path", "confirmed_at", "is_new", "memo",
  "box_shrink_hint", "store_mode", "lottery_form", "lottery_form_source", "selectable_stores",
  "created_at", "updated_at", "unconfirmed_fields", "cautions", "confidence", "update_history",
].join(",");

/** 自動処理（収集・再評価・調査・候補画面）用の軽量読み込み。購入・売却・履歴・画像・対戦など、抽選の登録判定に使わない大きな表を読まない（Egress削減 #258） */
export function loadAppDataLite(db: Db, householdId?: string): Promise<AppData> {
  return loadAppData(db, householdId, { lite: true, keepConditions: true });
}

/**
 * 世帯の全データを読み込む。householdId を指定すると、その世帯だけに絞る
 * （service_role で複数世帯を扱う通知ジョブ用。通常のユーザー接続はRLSで自世帯のみ）。
 */
export async function loadAppData(db: Db, householdId?: string, opts: { lite?: boolean; keepConditions?: boolean } = {}): Promise<AppData> {
  const lite = opts.lite === true;
  // 軽量モード（通知ジョブ専用・Egress削減）: 通知の判定に使わない大きな表（購入・売却・操作履歴・画像・対戦・開封実績など）は読まず、空にする。
  // 読む表と判定の対応: 抽選・応募・★・アカウント・資格・スキップ規則など。購入/売却/履歴を使う画面には使わないこと。
  const skipSel = (table: string): Promise<{ data: never[]; error: null }> => Promise.resolve({ data: [], error: null }); // eslint-disable-line @typescript-eslint/no-unused-vars
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テーブル名ごとの型を問わない共通の取得ヘルパー
  const sel = (table: string): any => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = (db as any).from(table).select("*");
    return householdId ? q.eq("household_id", householdId) : q;
  };
  const selAudit = async (cols: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q = (db as any).from("audit_logs").select(cols);
    if (householdId) q = q.eq("household_id", householdId);
    const r = await q.order("occurred_at", { ascending: false }).limit(50);
    if (r.error && cols !== "*") return selAudit("*"); // 列の不一致なら従来どおり全列で取り直す
    return r;
  };
  const selLotteries = async (cols: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q = (db as any).from("lotteries").select(cols);
    if (householdId) q = q.eq("household_id", householdId);
    const r = await q.is("archived_at", null).limit(5000);
    if (r.error && cols !== "*") return selLotteries("*"); // 列の不一致なら従来どおり全列で取り直す
    return r;
  };
  // 主要なテーブルの取得と同時に、設定・開封実績・標準画像も並行して取得する（以前は主要テーブルの後に順番に取得していた＝往復が3段増えていた。Stage 7O）
  const optionalP = loadOptional(db, householdId, lite, opts.keepConditions === true);
  const proposalsP = lite ? Promise.resolve([] as Awaited<ReturnType<typeof loadPendingGroupProposals>>) : loadPendingGroupProposals(db, householdId); // 承認待ちのグループ候補（Stage 8F。表が無い・本番では空）
  const usageP = lite ? Promise.resolve({} as Awaited<ReturnType<typeof loadUsage>>) : loadUsage(db, householdId);
  // 購入記録の標準画像（Stage 7E）。取得できなくても他のデータは読み込む
  const defaultImagesP = (async () => {
    const out: NonNullable<AppData["defaultImages"]> = {};
    try {
      if (lite) return out;
      const di = await db.from("item_default_images").select("category,sha256");
      for (const r of di.data ?? []) if (r.category === "single_card" || r.category === "other") out[r.category] = { url: `/api/default-image/${r.category}?v=${r.sha256.slice(0, 12)}` };
    } catch {
      /* 標準画像なしで続行 */
    }
    return out;
  })();
  // 主要テーブルの取得に失敗して先に例外になっても、未処理の拒否にならないようにする
  for (const p of [optionalP, usageP, defaultImagesP, proposalsP]) void p.catch(() => undefined);
  const q = await Promise.all([
    sel("profiles").order("sort_order").order("created_at"),
    sel("profile_target_rules"),
    sel("chains").order("created_at"),
    sel("stores").order("created_at"),
    sel("products").order("created_at"),
    sel("product_aliases"),
    sel("family_groups"),
    sel("identities"),
    sel("service_accounts"),
    sel("campaigns"),
    selLotteries(LOTTERY_APPDATA_COLS),
    sel("lottery_items").limit(20000),
    sel("lottery_management").limit(5000),
    sel("applications").limit(20000),
    lite ? skipSel("purchases") : sel("purchases").is("archived_at", null).limit(20000),
    lite ? skipSel("purchase_items") : sel("purchase_items").limit(50000),
    sel("skip_rules"),
    sel("skip_rule_exceptions"),
    lite ? skipSel("audit_logs") : selAudit(AUDIT_APPDATA_COLS),
    sel("application_rules"),
    sel("limit_exemptions"),
    sel("chain_requirements").is("archived_at", null),
    sel("account_eligibilities").is("archived_at", null),
    sel("application_item_results").limit(50000),
    lite ? skipSel("sales") : sel("sales").is("archived_at", null).limit(20000),
    lite ? skipSel("product_images") : sel("product_images"),
    lite ? skipSel("product_set_items") : sel("product_set_items"),
  ] as const);
  const failed = q.find((r) => r.error);
  if (failed?.error) throw new Error(`データの取得に失敗しました: ${failed.error.code ?? ""}`);

  const [profiles, rules, chains, stores, products, aliases, families, identities, accounts, campaigns, lotteries, items, mgmt, apps, purchases, pitems, skips, skipEx, audit, appRules, exemptions, reqs, elig, itemResults, sales, productImages, setItems] =
    q.map((r) => r.data ?? []) as unknown as [
      Database["public"]["Tables"]["profiles"]["Row"][],
      Database["public"]["Tables"]["profile_target_rules"]["Row"][],
      Database["public"]["Tables"]["chains"]["Row"][],
      Database["public"]["Tables"]["stores"]["Row"][],
      Database["public"]["Tables"]["products"]["Row"][],
      Database["public"]["Tables"]["product_aliases"]["Row"][],
      Database["public"]["Tables"]["family_groups"]["Row"][],
      Database["public"]["Tables"]["identities"]["Row"][],
      Database["public"]["Tables"]["service_accounts"]["Row"][],
      Database["public"]["Tables"]["campaigns"]["Row"][],
      Database["public"]["Tables"]["lotteries"]["Row"][],
      Database["public"]["Tables"]["lottery_items"]["Row"][],
      Database["public"]["Tables"]["lottery_management"]["Row"][],
      Database["public"]["Tables"]["applications"]["Row"][],
      Database["public"]["Tables"]["purchases"]["Row"][],
      Database["public"]["Tables"]["purchase_items"]["Row"][],
      Database["public"]["Tables"]["skip_rules"]["Row"][],
      Database["public"]["Tables"]["skip_rule_exceptions"]["Row"][],
      Database["public"]["Tables"]["audit_logs"]["Row"][],
      Database["public"]["Tables"]["application_rules"]["Row"][],
      Database["public"]["Tables"]["limit_exemptions"]["Row"][],
      Database["public"]["Tables"]["chain_requirements"]["Row"][],
      Database["public"]["Tables"]["account_eligibilities"]["Row"][],
      Database["public"]["Tables"]["application_item_results"]["Row"][],
      Database["public"]["Tables"]["sales"]["Row"][],
      Database["public"]["Tables"]["product_images"]["Row"][],
      Database["public"]["Tables"]["product_set_items"]["Row"][],
    ];
  // Storage は非公開。画像は /api/product-image/<id> 経由（ログイン本人の権限で取得）。URLは画像の内容ハッシュで決まり、
  // 読み込みのたびに変わる期限付きURLと違って、ブラウザが長期間キャッシュできる（差し替えるとハッシュが変わり自動で更新される）
  const imageUrl = (i: { id: string; sha256: string }, size: "full" | "thumb") => `/api/product-image/${i.id}?v=${i.sha256.slice(0, 12)}&s=${size}`;

  const liveLotteryIds = new Set(lotteries.map((l) => l.id));
  const [{ battles, settings, chainAliases, storeAliases, profileSettings, chainConditions, chainConditionStates, lotteryGroups }, usage, defaultImages, groupProposals] = await Promise.all([optionalP, usageP, defaultImagesP, proposalsP]);

  return {
    profiles: profiles.map((p) => {
      const mine = rules.filter((r) => r.profile_id === p.id);
      const allowChains = mine.filter((r) => r.mode === "allow" && r.store_id === null).map((r) => r.chain_id);
      return {
        id: p.id,
        label: p.label,
        kind: p.kind === "sub" ? ("sub" as const) : ("main" as const),
        linkedMainId: p.main_profile_id ?? null,
        initial: p.initial,
        color: p.color as ProfileColor,
        colorHex: p.color_hex,
        iconMark: p.icon_mark,
        notifyRecipientIds: p.notify_recipient_ids,
        active: p.active,
        isAdmin: (p as unknown as { is_admin?: boolean }).is_admin === true,
        allowedChainIds: allowChains.length > 0 ? allowChains : null,
        allowedStoreIds: mine.filter((r) => r.mode === "allow" && r.store_id !== null).map((r) => r.store_id as string),
        blockedChainIds: mine.filter((r) => r.mode === "block" && r.store_id === null).map((r) => r.chain_id),
        blockedStoreIds: mine.filter((r) => r.mode === "block" && r.store_id !== null).map((r) => r.store_id as string),
      };
    }),
    chains: chains.map((c) => ({ id: c.id, name: chainDisplayName({ name: c.name, brandGroup: c.brand_group, operationKind: c.operation_kind as "direct" | "other" | "unconfirmed" | null }), provisional: c.is_provisional, archived: c.archived_at != null, logoSrc: c.logo_path && c.logo_sha256 ? chainLogoUrl(c.id, c.logo_sha256) : null, brandGroup: c.brand_group ?? null, operationKind: (c.operation_kind ?? null) as "direct" | "other" | "unconfirmed" | null, boxShrinkHint: (c.box_shrink_hint ?? null) as BoxShrinkHint | null, storeSelectDefault: !!c.store_select_default, aliases: chainAliases.filter((a) => a.chain_id === c.id).map((a) => a.alias) })),
    stores: stores.map((s) => ({ id: s.id, chainId: s.chain_id, name: s.name, prefecture: s.prefecture, provisional: s.is_provisional, archived: s.archived_at != null, aliases: storeAliases.filter((a) => a.store_id === s.id).map((a) => a.alias), address: s.address_optional || null, lat: s.latitude === null ? null : Number(s.latitude), lng: s.longitude === null ? null : Number(s.longitude), roundTripFare: s.round_trip_fare ?? null, memo: s.memo || null, storeUrl: s.store_url || null, salesKind: isStoreKind(s.sales_kind) ? s.sales_kind : "physical" })),
    products: products.map((p) => ({
      id: p.id,
      officialName: p.official_name,
      aliases: aliases.filter((a) => a.product_id === p.id).map((a) => a.alias),
      shortName: ((p as unknown as { short_name?: string | null }).short_name ?? null) || null,
      legacyAliases: aliases.filter((a) => a.product_id === p.id && ((a as unknown as { source?: string }).source ?? "legacy") === "legacy").map((a) => a.alias),
      code: p.product_code ?? "",
      packsPerBox: p.packs_per_box,
      releaseDate: (p as unknown as { release_date?: string | null }).release_date ?? null,
      provisional: p.is_provisional,
      listPriceBox: p.list_price_box,
      listPricePack: p.list_price_pack,
      listPriceUnit: p.list_price_unit,
      memo: p.memo,
      sourceUrl: p.source_url,
      salesForm: p.sales_form as "pack_box" | "single_set" | null,
      productKind: (p.product_kind ?? null) as ProductKind | null,
      images: Object.fromEntries(
        productImages
          .filter((i) => i.product_id === p.id)
          .map((i) => [i.kind, { url: imageUrl(i, "full"), thumbUrl: i.thumb_path ? imageUrl(i, "thumb") : undefined, width: i.width, height: i.height, source: i.source as "import" | "manual", scale: i.display_scale != null ? Number(i.display_scale) : 1, offsetX: i.offset_x ?? 0, offsetY: i.offset_y ?? 0, contentBox: parseContentBox(i.content_box) }]),
      ),
      codeKind: p.product_code_kind as "official" | "custom" | null,
      archived: p.archived_at != null,
    })),
    productSetItems: setItems.map((s) => ({ id: s.id, setProductId: s.set_product_id, componentProductId: s.component_product_id, quantity: s.quantity })),
    familyGroups: families.map((f) => ({ id: f.id, label: f.label })),
    identities: identities.map((i) => ({
      id: i.id,
      label: i.display_label,
      familyGroupId: i.family_group_id,
      addressGroupId: i.address_group_id,
    })),
    accounts: accounts.map((a) => ({
      id: a.id,
      profileId: a.managed_by_profile_id,
      identityId: a.identity_id,
      chainId: a.chain_id,
      label: a.account_label,
      membership: a.membership_state as "eligible" | "ineligible" | "unknown",
      active: a.active,
    })),
    campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, chainId: c.chain_id, storeRule: c.store_rule as "one_store" | "multi" })),
    ...(lotteryGroups ? { lotteryGroups } : {}),
    ...(groupProposals.length > 0 ? { groupProposals } : {}),
    lotteries: lotteries.map((l) => mapLottery(l, items)),
    management: mgmt
      .filter((m) => liveLotteryIds.has(m.lottery_id))
      .map((m) => ({
        lotteryId: m.lottery_id,
        isManaged: m.is_managed,
        managedSource: m.managed_source as "manual" | "ai",
        managedAt: m.managed_at ?? undefined,
      })),
    applications: apps
      .filter((a) => liveLotteryIds.has(a.lottery_id))
      .map((a) => ({
        id: a.id,
        lotteryId: a.lottery_id,
        accountId: a.service_account_id,
        appliedAt: a.applied_at,
        state: a.state as "applied" | "cancelled",
        result: a.result_status as ResultStatus,
        itemResults: Object.fromEntries(itemResults.filter((r) => r.application_id === a.id).map((r) => [r.lottery_item_id, r.result_status as ResultStatus])),
        selectedItemId: a.selected_item_id,
        appliedItemIds: a.applied_item_ids ?? null,
        appliedStore: a.applied_store_id || a.applied_store_name ? { id: a.applied_store_id, name: a.applied_store_name, prefecture: a.applied_store_prefecture } : null,
        resultConfirmedAt: a.result_confirmed_at,
        fulfillment: a.fulfillment_status as FulfillmentStatus,
        createdAt: a.created_at,
      })),
    purchases: purchases.map((p) => ({
      id: p.id,
      applicationId: p.application_id,
      chainId: (p as { chain_id?: string | null }).chain_id ?? null,
      storeId: p.store_id,
      storeLabel: p.store_label,
      purchasedOn: dbToFlex(p.purchased_at ? "date_time" : p.purchased_date ? "date_only" : "unknown", p.purchased_date, p.purchased_at),
      channel: p.channel as "store" | "shipping" | "online" | "other",
      source: p.source_kind as "lottery" | "manual" | "import",
      buyerProfileId: p.buyer_profile_id,
      category: (p as { category?: string }).category ?? "pokemon_card",
      note: p.note,
      items: pitems
        .filter((i) => i.purchase_id === p.id)
        .map((i) => ({ id: i.id, productId: i.product_id, productLabel: i.product_label, lotteryItemId: i.lottery_item_id, quantity: i.quantity, unit: i.unit as ItemUnit, amountPaid: i.amount_paid })),
    })),
    sales: sales.map((x) => ({
      id: x.id,
      soldOn: x.sold_on,
      platform: x.platform,
      productId: x.product_id,
      productLabel: x.product_label,
      quantity: x.quantity,
      unit: x.unit as "box" | "pack" | "set" | "piece",
      boxState: ((x as { box_state?: string | null }).box_state ?? null) as ShrinkState | null,
      amount: x.amount,
      sellerProfileId: x.seller_profile_id,
      costAmount: x.cost_amount,
      costPurchaseItemId: x.cost_purchase_item_id,
      costQuantity: x.cost_quantity,
      fee: x.fee,
      shipping: x.shipping,
      memo: x.memo,
    })),
    skipRules: skips.map((s) => ({
      id: s.id,
      profileId: s.profile_id,
      scope: s.scope_type as "lottery" | "store" | "chain",
      scopeId: (s.lottery_id ?? s.store_id ?? s.chain_id) as string,
      exceptionLotteryIds: skipEx.filter((e) => e.skip_rule_id === s.id).map((e) => e.lottery_id),
    })),
    applicationRules: appRules.map((r) => ({
      id: r.id,
      scope: r.scope_type as "chain" | "campaign" | "lottery",
      scopeId: (r.chain_id ?? r.campaign_id ?? r.lottery_id) as string,
      basis: r.basis as "account" | "person" | "family" | "address",
      maxCount: r.max_count,
      across: r.counts_across as "lottery" | "campaign",
      confidence: r.confidence as "confirmed" | "unconfirmed",
    })),
    limitExemptions: exemptions.map((e) => ({ lotteryId: e.lottery_id, accountId: e.service_account_id, reason: e.reason })),
    requirements: reqs.map((r) => ({
      id: r.id,
      chainId: r.chain_id,
      kind: r.kind as "membership" | "point_card" | "purchase_history" | "id_verification" | "other",
      label: r.label,
      validMonths: r.valid_months,
    })),
    eligibilities: elig.map((e) => ({
      id: e.id,
      accountId: e.service_account_id,
      requirementId: e.requirement_id,
      state: e.state as "eligible" | "ineligible" | "unknown",
      verifiedOn: e.verified_on,
      validFrom: e.valid_from,
      validUntil: e.valid_until,
    })),
    audit: audit.map((a) => ({
      id: a.id,
      actorProfileId: a.actor_profile_id ?? "",
      at: a.occurred_at,
      entityType: a.entity_type,
      entityId: a.entity_id ?? "",
      action: a.action,
      before: a.before_json ?? null,
      after: a.after_json ?? null,
    })),
    battles,
    ...usage,
    settings,
    profileSettings,
    defaultImages,
    chainConditions,
    chainConditionStates,
  };
}

// ------------------------------------------------------------------ 抽選の登録・編集

/**
 * 抽選の新規登録(id=null)／編集。系列・店舗・商品は既存マスターの選択でも未登録名の自由入力でもよく、
 * 未登録なら仮登録として自動作成する（名称照合で重複作成しない）。マスター・抽選・明細・★・応募状況は
 * DB関数 save_lottery_tx 内の1トランザクションで保存され、途中で失敗すると全体がロールバックされる。
 * 新規時は応募状況（応募済み/当選/落選）も同時登録でき、締切が過去でもエラーにしない。編集時は応募・当落に触れない。
 */
export async function saveLottery(
  db: Db,
  householdId: string,
  id: string | null,
  raw: LotteryInput,
  actor: string | null,
  /** 定期実行（ログインなし・service_role）からの新規登録。世帯を引数で指定して登録する */
  opts: { asService?: boolean; /** 自動収集による登録（新規店舗は未確認として登録する。手動登録は確認済み） */ autoCollected?: boolean } = {},
): Promise<ServiceResult<{ id: string }>> {
  const parsed = lotteryInputSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "入力内容を確認してください");
  const input = parsed.data;
  if (actor !== null && !uuid.safeParse(actor).success) return fail("リクエストが不正です");
  if (id !== null && !uuid.safeParse(id).success) return fail("リクエストが不正です");
  const modeError = validateMultiMode(input.multiMode, input.items.length);
  if (modeError) return fail(modeError);
  if (input.multiMode === "choose_one" && input.applications.length > 0) {
    // 「どの商品に応募したか」はユーザーごとに必要なため、登録後にカード上で選択する
    return fail("希望商品を1つ選んで応募する方式では、登録後に応募するユーザーごとに希望商品を選択してください");
  }

  if (id !== null) {
    // 応募・当落の記録がある商品の削除・抽選方式の変更で、商品別の当落などを壊さない（画面でも止めるが、サーバーでも確認する）
    const [{ data: cur }, { data: existing }, { data: apps }] = await Promise.all([
      db.from("lotteries").select("multi_mode").eq("id", id).maybeSingle(),
      db.from("lottery_items").select("id").eq("lottery_id", id),
      db.from("applications").select("id,state,selected_item_id").eq("lottery_id", id),
    ]);
    const live = (apps ?? []).filter((a) => a.state === "applied");
    if (cur && cur.multi_mode !== input.multiMode && live.length > 0) return fail("応募の記録があるため、抽選方式は変更できません");
    const keep = new Set(input.items.map((i) => i.id).filter((x): x is string => !!x));
    const removed = (existing ?? []).map((e) => e.id).filter((x) => !keep.has(x));
    if (removed.length > 0 && (apps ?? []).length > 0) {
      const appIds = (apps ?? []).map((a) => a.id);
      const { data: results } = await db.from("application_item_results").select("lottery_item_id").in("application_id", appIds).in("lottery_item_id", removed);
      const referenced = (results ?? []).length > 0 || (apps ?? []).some((a) => a.selected_item_id && removed.includes(a.selected_item_id));
      if (referenced) return fail("応募・当落の記録がある商品は削除できません");
    }
  }

  // 「オンライン」「通販」「通販店」などの店舗名は、同じ系列の既存のオンライン店舗に寄せる。無ければ標準の店舗名「通販」で登録する（Stage 7S）
  const onlineInput = !input.store.id && isOnlineStoreName(input.store.name);
  if (onlineInput && input.chain.id) {
    const [{ data: ch }, { data: ss }] = await Promise.all([db.from("chains").select("name").eq("id", input.chain.id).maybeSingle(), db.from("stores").select("id,name,sales_kind").eq("chain_id", input.chain.id).is("archived_at", null)]);
    const online = (ss ?? []).filter((r) => isOnlineStore({ name: r.name, salesKind: r.sales_kind }, ch?.name));
    if (online.length === 1) input.store = { id: online[0].id, name: online[0].name, prefecture: "" };
    else if (online.length === 0) input.store = { id: null, name: ONLINE_STORE_NAME, prefecture: "" };
  }
  // 9H-3J: 系列が未選択（名前だけ）のときは、新規の系列を作る前に、既存の系列（正式名・別名・英語/カタカナ/略称の表記揺れ）との重複を検査する。
  // 一意に確認できた既存の系列があれば、それに紐付ける（新規作成しない）。似ているだけの系列には寄せない（その場合は従来どおり）。人間が選んだ系列は変更しない
  // 9H-3S: 系列・商品の名寄せは、手動登録・自動収集・自律型AIで共通の仕組み（正式名・別名〔確認済み／AI推定〕・複合名称・表記揺れ）を使う。
  // 一意に確認できたマスターに紐付ける（新しい仮登録マスターを作らない）。根拠が十分なら別名を学習し、足りなければ関連候補として保持する（人が確定した情報は上書きしない）
  {
    const origin = opts.autoCollected || opts.asService ? ("ai" as const) : ("collector" as const);
    if (!input.chain.id && input.chain.name.trim()) {
      const r = await resolveMasterAndLearn(db, householdId, "chain", input.chain.name, { origin, actor });
      if (r.matchedId) input.chain = { id: r.matchedId, name: r.matchedName ?? input.chain.name };
    }
    const pending = input.items.filter((it) => !it.product.id && it.product.name.trim());
    if (pending.length > 0) {
      const productMasters = await loadMasterEntries(db, householdId, "product");
      for (const it of pending) {
        const r = await resolveMasterAndLearn(db, householdId, "product", it.product.name, { origin, actor, masters: productMasters });
        if (r.matchedId) it.product = { id: r.matchedId, name: r.matchedName ?? it.product.name };
      }
    }
  }
  // 保存前の確認は互いに独立なので、並行して行う（編集前の注意の状態・新規店舗かどうか。Stage 7O）
  const newStoreName = id === null && !input.store.id && !isDummyStoreName(input.store.name) && input.store.name !== SELECT_STORE_PLACEHOLDER ? input.store.name.trim() : "";
  const [prevSnap, storeExisted] = await Promise.all([
    id !== null ? readEditSnapshot(db, id) : Promise.resolve(null),
    (async () => {
      // 新規店舗の登録状態: 自動収集=未確認 / 手動=確認済み（既存の店舗を使う場合は変更しない）
      if (!newStoreName) return true;
      if (!input.chain.id) return false;
      const [{ data: chain }, { data: ss }] = await Promise.all([db.from("chains").select("name").eq("id", input.chain.id).maybeSingle(), db.from("stores").select("name").eq("chain_id", input.chain.id)]);
      return (ss ?? []).some((r) => storeKey(r.name, chain?.name) === storeKey(newStoreName, chain?.name));
    })(),
  ]);
  // 抽選形態の記録（8F-6）: 手動の分類を、収集・AIが上書きしないために、保存前の状態を読む
  const prevForm = id !== null ? ((await (db as any).from("lotteries").select("store_mode,lottery_form_source").eq("id", id).maybeSingle()).data as { store_mode: string | null; lottery_form_source: string | null } | null) : null; // eslint-disable-line @typescript-eslint/no-explicit-any
  const formCols = nextFormColumns({ isNew: id === null, byUser: !opts.autoCollected && !opts.asService, prevMode: prevForm?.store_mode ?? null, prevSource: (prevForm?.lottery_form_source ?? null) as FormSource | null, nextMode: input.storeMode });
  const payload = buildLotteryPayload(input, id, actor);
  const { data, error } = opts.asService && id === null
    ? await db.rpc("save_lottery_tx_as", { p: payload as never, p_actor: actor as string, p_household: householdId })
    : await db.rpc("save_lottery_tx", { p: payload as never, p_actor: actor as string });
  if (error) return fail(mapDbError(error));
  // 初期値のまま（利用者が確認していない）項目を記録する。確認済みの項目は外す（応募方法・受取方法の「初期値」表示用）。
  // 保存は主処理とは別の更新だが、失敗しても抽選自体は保存済み（表示上の印が付かないだけ）なのでエラーにはしない。
  // 発表方法・応募条件の標準分類（save_lottery_tx は分類列を持たないため、同じ操作の直後に保存する。失敗は利用者に伝える）。
  // 初期値の印（unconfirmed_fields）も同じ更新にまとめる（往復を1回減らす。Stage 7O）
  const tax = await db
    .from("lotteries")
    .update({
      unconfirmed_fields: input.unconfirmedFields,
      announcement_methods: normalizeAnnounceMethods(input.announcementMethods),
      announcement_target: input.announcementTarget,
      announcement_inferred: input.announcementInferred,
      requirement_tags: normalizeRequirementTags(input.requirementTags),
      requirement_logic: input.requirementLogic,
      store_mode: input.storeMode,
      selectable_stores: input.storeMode === "select_on_apply" && input.selectableStores.length > 0 ? input.selectableStores : null,
      requirement_details: sanitizeRequirementDetails(input.requirementDetails) as unknown as Database["public"]["Tables"]["lotteries"]["Update"]["requirement_details"],
      ...(formCols ?? {}),
    } as never)
    .eq("id", data as string);
  if (tax.error) return fail("抽選は保存しましたが、発表方法・応募条件の分類を保存できませんでした。もう一度保存してください");
  if (newStoreName && !storeExisted && !opts.autoCollected && !opts.asService) {
    const { data: l } = await db.from("lotteries").select("store_id").eq("id", data as string).maybeSingle();
    if (l?.store_id) await db.from("stores").update({ is_provisional: false }).eq("id", l.store_id).eq("is_provisional", true);
  }
  // 編集後の再評価: 相違の注意は、該当項目を利用者が変更したときだけ解消する（失敗しても保存自体は成功のまま）
  if (prevSnap) {
    try {
      const nextSnap = await readEditSnapshot(db, data as string);
      if (nextSnap) {
        const pruned = pruneCautionsOnEdit(prevSnap.cautions, prevSnap.snap, nextSnap.snap);
        if (pruned.length !== prevSnap.cautions.length) await db.from("lotteries").update({ cautions: pruned as unknown as Json }).eq("id", data as string);
      }
    } catch {
      /* 再評価できなくても保存は成功 */
    }
  }
  // 登録経路（新規）: 手動登録／AIを利用した手動登録。自動収集は収集処理が「自動収集」に上書きする
  if (id === null) await db.from("lotteries").update({ registration_path: input.aiFeedback ? "manual_ai" : "manual" }).eq("id", data as string);
  // AI読み取りから新規登録した場合: AIの抽出結果と最終内容の比較を1回だけ記録する（失敗しても登録自体は成功のまま）
  if (id === null && input.aiFeedback) {
    try {
      await recordAiFeedback(db, data as string, input, actor);
    } catch {
      /* 記録できなくても抽選の保存には影響しない */
    }
  }
  return ok({ id: data as string });
}

/**
 * 店舗別の一括登録（Stage 7L）。共通の抽選内容を、選んだ店舗ごとに独立した抽選として1トランザクションで登録する（DB関数 save_lottery_bulk_tx）。
 *  - 1店舗でも失敗すれば全体を取り消す（途中までの不完全な登録を残さない）。同じ操作ID（opId）の再実行は、作成済みの結果を返す（二重登録しない）。
 *  - 同じ店舗・同じ商品の抽選が登録済み（重複）の店舗は、新規登録の対象から除き、skipped として返す。既存の応募履歴には触れない。
 *  - 作成した抽選は一括登録グループ（lottery_bulk_groups）で関連づける。各抽選のIDは独立で、1店舗の編集は他店舗に影響しない。
 */
export async function saveLotteryBulk(
  db: Db,
  rawInputs: LotteryInput[],
  opId: string,
  candidateId: string | null,
  actor: string | null,
): Promise<ServiceResult<{ ids: string[]; groupId: string; replayed: boolean; skipped: { storeName: string; reason: string }[] }>> {
  if (!uuid.safeParse(opId).success || (candidateId !== null && !uuid.safeParse(candidateId).success) || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  if (!Array.isArray(rawInputs) || rawInputs.length < 1) return fail("登録する店舗を選択してください");
  if (rawInputs.length > 30) return fail("一括登録できるのは30店舗までです");
  const inputs: z.output<typeof lotteryInputSchema>[] = [];
  for (const raw of rawInputs) {
    const parsed = lotteryInputSchema.safeParse(raw);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "入力内容を確認してください");
    const input = parsed.data;
    const modeError = validateMultiMode(input.multiMode, input.items.length);
    if (modeError) return fail(modeError);
    if (!input.store.id && !input.store.name.trim()) return fail("店舗を選択してください");
    if (input.storeMode !== "fixed") return fail("店舗別の一括登録は、店舗固定の抽選にだけ使えます");
    if (input.newCampaign || input.applications.length > 0) return fail("一括登録では、新しいキャンペーンの作成と応募状況の同時登録はできません");
    inputs.push(input);
  }
  // 同じ店舗の重複選択（IDまたは名称）
  const seen = new Set<string>();
  for (const i of inputs) {
    const key = i.store.id ?? `n:${i.store.name.normalize("NFKC").toLowerCase().replace(/\s+/g, "")}`;
    if (seen.has(key)) return fail("同じ店舗が重複して選択されています");
    seen.add(key);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表・関数は生成型に含まれない場合がある
  const raw = db as any;
  // 同じ操作の再実行: 作成済みの結果をそのまま返す
  const prev = await raw.from("lottery_bulk_groups").select("id").eq("op_id", opId).maybeSingle();
  if (prev.data) {
    const { data: ls } = await db.from("lotteries").select("id").eq("bulk_group_id" as never, prev.data.id as never).order("created_at");
    return ok({ ids: (ls ?? []).map((l) => l.id), groupId: prev.data.id as string, replayed: true, skipped: [] });
  }
  // 登録済みの同じ店舗・同じ商品の抽選は対象から除く
  const app = await loadAppData(db);
  const skipped: { storeName: string; reason: string }[] = [];
  const todo: z.output<typeof lotteryInputSchema>[] = [];
  const nk = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  for (const i of inputs) {
    // 名称だけで入力された店舗が、同じ系列の既存の店舗と同じなら、既存の店舗として扱う（DB側も名称で既存を使うため、重複の確認をそろえる）
    if (!i.store.id && i.chain.id) {
      const same = app.stores.find((st) => st.chainId === i.chain.id && !st.archived && nk(st.name) === nk(i.store.name));
      if (same) i.store = { ...i.store, id: same.id, name: same.name };
    }
    const dup = findDuplicates(i as never, app.lotteries, undefined, { chains: app.chains, stores: app.stores });
    if (dup.length > 0) skipped.push({ storeName: i.store.name || app.stores.find((s) => s.id === i.store.id)?.name || "", reason: dup[0].reason });
    else todo.push(i);
  }
  if (todo.length === 0) return fail("選択した店舗は、すべて同じ抽選が登録済みです");
  const ops = todo.map((input) => ({
    save: buildLotteryPayload(input, null, actor),
    unconfirmed: input.unconfirmedFields,
    tax: {
      announcement_methods: normalizeAnnounceMethods(input.announcementMethods),
      announcement_target: input.announcementTarget,
      announcement_inferred: input.announcementInferred,
      requirement_tags: normalizeRequirementTags(input.requirementTags),
      requirement_logic: input.requirementLogic,
      requirement_details: sanitizeRequirementDetails(input.requirementDetails),
    },
  }));
  const { data, error } = await raw.rpc("save_lottery_bulk_tx", { p_ops: ops, p_actor: actor, p_op_id: opId, p_chain: todo[0].chain.id, p_candidate: candidateId });
  if (error) return fail(mapDbError(error));
  const r = data as { group_id: string; ids: string[]; replayed: boolean };
  return ok({ ids: r.ids, groupId: r.group_id, replayed: r.replayed, skipped });
}

/**
 * 同系列の他店舗へ複製（Stage 8U）。DB関数 duplicate_lottery_tx が1トランザクションで行う（1店舗でも失敗すれば全体を取り消す）。
 *  - 複製先: 既存の店舗（同じ系列）と、新しい店舗（同じ系列に同名があればそれを使い、なければ仮登録）。
 *  - 店舗ごとに独立した抽選を作る（応募・当落・メモ・自動収集のキー・確認履歴は引き継がない）。同じ店舗に同じ内容（商品・締切）がある店舗は作らず skipped に返す。
 *  - group=true（既定）のとき、元と複製先を1つの抽選グループにまとめる。
 */
export interface DuplicateOptions {
  /** 新しく追加する店舗（同じ系列） */
  newStores?: { name: string; prefecture: string }[];
  /** グループにまとめる（既定 true） */
  group?: boolean;
  origin?: "duplicate" | "save_and_duplicate";
  /** 操作ID（画面の1回の操作ごとに発行）。同じ操作IDの再送は、作成済みの結果を返す（二重に作らない。Stage 8U-3） */
  opId?: string;
}
export interface DuplicateResult {
  ids: string[];
  skipped: { storeName: string; reason: string }[];
  groupId: string | null;
  /** 同じ操作IDの再送で、作成済みの結果を返したか */
  replayed?: boolean;
}
const newStoreSchema = z.object({ name: z.string().trim().min(1).max(80), prefecture: z.string().trim().max(10) });
export async function duplicateLottery(
  db: Db,
  _householdId: string,
  lotteryId: string,
  storeIds: string[],
  actor: string | null,
  opts: DuplicateOptions = {},
): Promise<ServiceResult<DuplicateResult>> {
  const ids = z.array(z.uuid()).max(30).safeParse(storeIds);
  const news = z.array(newStoreSchema).max(30).safeParse(opts.newStores ?? []);
  if (!uuid.safeParse(lotteryId).success || !ids.success || !news.success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  if (ids.data.length + news.data.length < 1) return fail("複製先の店舗を選択してください");
  if (ids.data.length + news.data.length > 30) return fail("複製できるのは30店舗までです");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const args = { p_lottery: lotteryId, p_store_ids: ids.data, p_new_stores: news.data, p_group: opts.group !== false, p_actor: actor, p_origin: opts.origin ?? "duplicate" };
  if (opts.opId !== undefined && !uuid.safeParse(opts.opId).success) return fail("リクエストが不正です");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { data, error } = opts.opId ? await (db as any).rpc("duplicate_lottery_op_tx", { ...args, p_op: opts.opId }) : await (db as any).rpc("duplicate_lottery_tx", args);
  if (error) return fail(mapDuplicateError(error));
  return ok(toDuplicateResult(data));
}

function toDuplicateResult(data: unknown): DuplicateResult {
  const r = (data ?? {}) as { ids?: string[]; skipped?: { name?: string; reason?: string }[]; groupId?: string | null; replayed?: boolean };
  return { ids: r.ids ?? [], skipped: (r.skipped ?? []).map((x) => ({ storeName: x.name ?? "", reason: x.reason ?? "" })), groupId: r.groupId ?? null, replayed: r.replayed === true };
}

/** 操作ID（保存して複製・他店舗に複製）の結果の確認。通信が途切れて結果が分からないときに使う。見つからなければ null（実行されていない、または失敗してロールバックされた） */
export async function lotteryOperationResult(db: Db, opId: string): Promise<ServiceResult<(DuplicateResult & { lotteryId?: string }) | null>> {
  if (!uuid.safeParse(opId).success) return fail("リクエストが不正です");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { data, error } = await (db as any).rpc("lottery_op_result", { p_op: opId });
  if (error) return fail(mapDbError(error));
  if (!data) return ok(null);
  return ok({ ...toDuplicateResult(data), lotteryId: (data as { lotteryId?: string }).lotteryId });
}

function mapDuplicateError(e: { message?: string; code?: string }): string {
  const m = e.message ?? "";
  if (/no target stores/.test(m)) return "複製先の店舗を選択してください（元の店舗以外）";
  if (/store does not belong/.test(m)) return "複製先は同じ系列の店舗のみ選択できます";
  if (/source lottery is archived/.test(m)) return "除外済みの抽選は複製できません";
  if (/invalid store name/.test(m)) return "店舗名は1〜80文字で入力してください";
  if (/op reused with different params/.test(m)) return "同じ操作の内容が変わっています。画面を開き直してやり直してください";
  if (/too many stores/.test(m)) return "複製できるのは30店舗までです";
  return mapDbError(e as never);
}

/**
 * 新規登録して、そのまま他店舗へ複製（保存して複製。Stage 8U-3 で単一のトランザクションに変更）。
 * DB関数 save_lottery_and_duplicate_tx が、元の抽選の保存・分類などの追記・新しい店舗の追加・複製先の作成・グループ化・操作の記録までを1トランザクションで行う。
 * どこで失敗しても全体をロールバックする（以前の「複製に失敗したら元の抽選を除外する」補償処理は廃止。不要な除外履歴は残らない）。
 * opId（画面の1回の操作ごとに発行）が同じ再送は、作成済みの結果を返す（二重に作らない）。通信が途切れた場合は lotteryOperationResult で結果を確認できる。
 */
export async function saveLotteryAndDuplicate(
  db: Db,
  householdId: string,
  raw: LotteryInput,
  storeIds: string[],
  newStores: { name: string; prefecture: string }[],
  actor: string | null,
  opId: string,
): Promise<ServiceResult<DuplicateResult & { lotteryId: string }>> {
  const ids = z.array(z.uuid()).max(30).safeParse(storeIds);
  const news = z.array(newStoreSchema).max(30).safeParse(newStores);
  if (!uuid.safeParse(opId).success || !ids.success || !news.success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  if (ids.data.length + news.data.length < 1) return fail("複製先の店舗を選択してください");
  if (ids.data.length + news.data.length > 30) return fail("複製できるのは30店舗までです");
  const parsed = lotteryInputSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "入力内容を確認してください");
  const input = parsed.data;
  const modeError = validateMultiMode(input.multiMode, input.items.length);
  if (modeError) return fail(modeError);
  if (input.multiMode === "choose_one" && input.applications.length > 0) return fail("希望商品を1つ選んで応募する方式では、登録後に応募するユーザーごとに希望商品を選択してください");
  if (input.storeMode !== "fixed") return fail("店舗が決まっている抽選だけ、保存して複製できます");

  // 「オンライン」「通販」などの店舗名の寄せ（通常の保存と同じ）。新しい店舗かどうかも、通常の保存と同じ判定
  const onlineInput = !input.store.id && isOnlineStoreName(input.store.name);
  if (onlineInput && input.chain.id) {
    const [{ data: ch }, { data: ss }] = await Promise.all([db.from("chains").select("name").eq("id", input.chain.id).maybeSingle(), db.from("stores").select("id,name,sales_kind").eq("chain_id", input.chain.id)]);
    const online = (ss ?? []).filter((r) => isOnlineStore({ name: r.name, salesKind: r.sales_kind }, ch?.name));
    if (online.length === 1) input.store = { id: online[0].id, name: online[0].name, prefecture: "" };
    else if (online.length === 0) input.store = { id: null, name: ONLINE_STORE_NAME, prefecture: "" };
  }
  const newStoreName = !input.store.id && !isDummyStoreName(input.store.name) && input.store.name !== SELECT_STORE_PLACEHOLDER ? input.store.name.trim() : "";
  let storeExisted = true;
  if (newStoreName) {
    if (!input.chain.id) storeExisted = false;
    else {
      const [{ data: chain }, { data: ss }] = await Promise.all([db.from("chains").select("name").eq("id", input.chain.id).maybeSingle(), db.from("stores").select("name").eq("chain_id", input.chain.id)]);
      storeExisted = (ss ?? []).some((r) => storeKey(r.name, chain?.name) === storeKey(newStoreName, chain?.name));
    }
  }
  const payload = buildLotteryPayload(input, null, actor);
  const post = {
    unconfirmed: input.unconfirmedFields,
    announcement_methods: normalizeAnnounceMethods(input.announcementMethods),
    announcement_target: input.announcementTarget,
    announcement_inferred: input.announcementInferred,
    requirement_tags: normalizeRequirementTags(input.requirementTags),
    requirement_logic: input.requirementLogic,
    store_mode: input.storeMode,
    selectable_stores: null,
    requirement_details: sanitizeRequirementDetails(input.requirementDetails),
    registration_path: input.aiFeedback ? "manual_ai" : "manual",
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { data, error } = await (db as any).rpc("save_lottery_and_duplicate_tx", { p: payload, p_post: post, p_confirm_store: !!newStoreName && !storeExisted, p_store_ids: ids.data, p_new_stores: news.data, p_actor: actor, p_op: opId });
  if (error) return fail(mapDuplicateError(error));
  const res = toDuplicateResult(data);
  const lotteryId = (data as { lotteryId?: string }).lotteryId as string;
  // AI読み取りから登録した場合の修正の記録は、通常の保存と同じく、登録後の別の記録（失敗しても登録自体は成功のまま。再送では二重に記録しない）
  if (input.aiFeedback && !res.replayed) {
    try {
      await recordAiFeedback(db, lotteryId, input, actor);
    } catch {
      /* 記録できなくても抽選の保存には影響しない */
    }
  }
  void householdId;
  return ok({ ...res, lotteryId });
}

// ------------------------------------------------------------------ 除外（理由つき）・抽選グループ（Stage 8U）
export const EXCLUSION_REASONS = ["region", "untrusted", "area_chain", "duplicate", "other_game", "other", "unspecified"] as const;
export interface ExclusionInput {
  reason: (typeof EXCLUSION_REASONS)[number];
  /** 重複を理由にした場合の参照先の抽選 */
  duplicateOfId?: string | null;
  note?: string;
}
/**
 * 登録済みの抽選の除外（理由つき）。DB関数 exclude_lottery_tx が、アーカイブと除外記録（日時・対象・理由・操作ユーザー・除外時点の事実）を1トランザクションで行う。
 * 物理削除はしない（応募・当落・購入の履歴を保持）。ユーザー別の「スルー」とは別。収集条件は自動では変更しない。
 */
export async function excludeLottery(db: Db, lotteryId: string, ex: ExclusionInput, actor: string | null): Promise<ServiceResult> {
  const p = z
    .object({ reason: z.enum(EXCLUSION_REASONS), duplicateOfId: z.uuid().nullable().optional(), note: z.string().trim().max(500).optional() })
    .safeParse(ex);
  if (!uuid.safeParse(lotteryId).success || !p.success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  if (p.data.reason === "duplicate" ? false : !!p.data.duplicateOfId) return fail("重複先は、理由が「重複」のときだけ指定できます");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { error } = await (db as any).rpc("exclude_lottery_tx", { p_lottery: lotteryId, p_reason: p.data.reason, p_duplicate_of: p.data.duplicateOfId ?? null, p_note: p.data.note ?? "", p_actor: actor });
  if (error) {
    if (/already excluded/.test(error.message ?? "")) return fail("すでに除外されています");
    if (/lottery not found/.test(error.message ?? "")) return fail("対象のデータが見つかりません");
    if (/invalid duplicate target/.test(error.message ?? "")) return fail("重複先の抽選が正しくありません");
    return fail(mapDbError(error));
  }
  return ok(undefined);
}

export interface GroupOptions {
  /** 既存のグループへ追加する場合 */
  groupId?: string | null;
  title?: string;
  /** グループ化の根拠（共通の項目・メモなど） */
  basis?: Record<string, unknown>;
}
/** 同一条件の別店舗か、対象と追加先の最新データで確認する。service_role のときは世帯を必ず明示。 */
export async function validateGroupingMembers(db: Db, lotteryIds: string[], groupId: string | null, householdId?: string): Promise<ServiceResult> {
  const inputIds = [...new Set(lotteryIds)];
  if (!inputIds.length || inputIds.length > 100) return fail("抽選の件数が不正です");
  const groupQuery = db.from("lotteries").select("*");
  const selectedQuery = db.from("lotteries").select("*");
  const itemsQuery = db.from("lottery_items").select("*");
  const [selected, existing] = await Promise.all([
    (householdId ? selectedQuery.eq("household_id", householdId) : selectedQuery).in("id", inputIds).is("archived_at", null),
    groupId
      ? (householdId ? groupQuery.eq("household_id", householdId) : groupQuery).eq("bulk_group_id" as never, groupId as never).is("archived_at", null).limit(101)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (selected.error || existing.error) return fail("抽選の応募期間・条件を確認できませんでした。再読み込みしてください");
  if (selected.data?.length !== inputIds.length) return fail("除外済み・存在しない抽選は、グループにできません");
  const unique = new Map([...(selected.data ?? []), ...(existing.data ?? [])].map((l) => [l.id, l]));
  if (unique.size > 100) return fail("グループにまとめられる抽選は100件までです");
  const itemRows = await (householdId ? itemsQuery.eq("household_id", householdId) : itemsQuery).in("lottery_id", [...unique.keys()]);
  if (itemRows.error || !itemRows.data) return fail("抽選の対象商品を確認できませんでした。再読み込みしてください");
  const groupItems = itemRows.data;
  if (!canGroupLotteries([...unique.values()].map((l) => mapLottery(l, groupItems)))) {
    return fail("応募期間や条件が一致する別店舗の抽選だけをまとめられます");
  }
  return ok(undefined);
}

/** 複数の抽選をグループにまとめる（新規または既存グループへ追加）。同じ系列のみ。抽選ID・応募・当選の記録は変えない（DB関数 group_lotteries_tx） */
export async function groupLotteries(db: Db, lotteryIds: string[], opts: GroupOptions, actor: string | null): Promise<ServiceResult<{ groupId: string }>> {
  const ids = z.array(z.uuid()).min(1).max(100).safeParse(lotteryIds);
  const p = z.object({ groupId: z.uuid().nullable().optional(), title: z.string().trim().max(100).optional() }).safeParse({ groupId: opts.groupId ?? null, title: opts.title ?? "" });
  if (!ids.success || !p.success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  if (!p.data.groupId && ids.data.length < 2) return fail("グループにするには、2件以上の抽選を選択してください");
  const check = await validateGroupingMembers(db, ids.data, p.data.groupId ?? null);
  if (!check.ok) return check;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { data, error } = await (db as any).rpc("group_lotteries_tx", { p_ids: ids.data, p_group: p.data.groupId ?? null, p_title: p.data.title ?? "", p_origin: "manual", p_basis: { ...(opts.basis ?? {}), by: "manual" }, p_actor: actor });
  if (error) {
    const m = error.message ?? "";
    if (/same chain/.test(m)) return fail("グループにできるのは、同じ系列の抽選だけです");
    if (/not found or archived/.test(m)) return fail("除外済み・存在しない抽選は、グループにできません");
    if (/group not found/.test(m)) return fail("グループが見つかりません（解除済みか、系列が異なります）");
    return fail(mapDbError(error));
  }
  return ok({ groupId: data as string });
}
/** 解除の理由（Stage 8F）。分類（別の企画・期間が違う・条件が違う・その他）と自由記述。今後のAIの判断に使う（同じ組を自動でまとめ直さない） */
export interface UngroupReason {
  code?: "different_campaign" | "period_differs" | "conditions_differ" | "other";
  note?: string;
}
const REASON_CODES = ["different_campaign", "period_differs", "conditions_differ", "other"];
/** 理由があるときだけ、DB関数へ渡す（理由の引数が無い旧い構造でも、理由なしなら動く） */
const reasonArgs = (r?: UngroupReason): Record<string, string> => ({
  ...(r?.code && REASON_CODES.includes(r.code) ? { p_reason: r.code } : {}),
  ...(r?.note?.trim() ? { p_note: r.note.trim().slice(0, 300) } : {}),
});
export async function ungroupLottery(db: Db, lotteryId: string, actor: string | null, reason?: UngroupReason): Promise<ServiceResult> {
  if (!uuid.safeParse(lotteryId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { error } = await (db as any).rpc("ungroup_lottery_tx", { p_lottery: lotteryId, p_actor: actor, ...reasonArgs(reason) });
  return error ? fail(mapDbError(error)) : ok(undefined);
}
export async function dissolveLotteryGroup(db: Db, groupId: string, actor: string | null, reason?: UngroupReason): Promise<ServiceResult> {
  if (!uuid.safeParse(groupId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい関数は生成型に含まれない場合がある
  const { error } = await (db as any).rpc("dissolve_lottery_group_tx", { p_group: groupId, p_actor: actor, ...reasonArgs(reason) });
  if (error) return fail(/group not found/.test(error.message ?? "") ? "グループが見つかりません（解除済みです）" : mapDbError(error));
  return ok(undefined);
}

export async function setEventState(db: Db, lotteryId: string, state: EventState, actor: string | null): Promise<ServiceResult> {
  const s = z.enum(["before", "open", "cancelled", "postponed"]).safeParse(state);
  if (!s.success || !uuid.safeParse(lotteryId).success) return fail("リクエストが不正です");
  const { data, error } = await db.from("lotteries").update({ event_state: s.data, updated_by_profile_id: actor }).eq("id", lotteryId).select("id").maybeSingle();
  if (error) return fail(mapDbError(error));
  return data ? ok(undefined) : fail("対象のデータが見つかりません");
}

/** 誤登録の退避。物理削除はしない（応募・購入履歴を保持）。 */
export async function archiveLottery(db: Db, lotteryId: string, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(lotteryId).success) return fail("リクエストが不正です");
  const { data, error } = await db.from("lotteries").update({ archived_at: nowIso(), updated_by_profile_id: actor }).eq("id", lotteryId).select("id").maybeSingle();
  if (error) return fail(mapDbError(error));
  return data ? ok(undefined) : fail("対象のデータが見つかりません");
}

/** 退避した抽選を元に戻す（整理の取り消し）。応募・購入履歴は退避中も保持されている */
export async function restoreLottery(db: Db, lotteryId: string, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(lotteryId).success) return fail("リクエストが不正です");
  const { data, error } = await db.from("lotteries").update({ archived_at: null, updated_by_profile_id: actor }).eq("id", lotteryId).not("archived_at", "is", null).select("id").maybeSingle();
  if (error) return fail(mapDbError(error));
  return data ? ok(undefined) : fail("元に戻せる抽選が見つかりません");
}

// ------------------------------------------------------------------ ★・応募・当落・購入・スルー
export async function setManaged(db: Db, householdId: string, lotteryId: string, isManaged: boolean, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(lotteryId).success) return fail("リクエストが不正です");
  const denied = await subScopeError(db, actor, await chainOfLottery(db, lotteryId));
  if (denied) return fail(denied);
  const { error } = await db.from("lottery_management").upsert(
    {
      lottery_id: lotteryId, household_id: householdId, is_managed: isManaged, managed_source: "manual",
      managed_at: isManaged ? nowIso() : undefined, reviewed_at: nowIso(), updated_by_profile_id: actor,
    },
    { onConflict: "lottery_id" },
  );
  if (error) return fail(mapDbError(error));
  if (isManaged) await db.from("lotteries").update({ is_new: false }).eq("id", lotteryId);
  return ok(undefined);
}

/**
 * 締切後などに、記録し忘れていた応募を後から記録する（履歴の補正）。実際の応募日時が不明なら appliedAt は null のまま保存し、
 * 現在日時を実際の応募日時として偽って保存しない。appliedAt は JST の "YYYY-MM-DDTHH:mm"。
 */
export interface ApplyOptions {
  backfill?: boolean;
  appliedAt?: string | null;
  /** 応募した店舗（店舗選択式の抽選。応募記録＝プロフィールごとに保存。Stage 6N） */
  appliedStore?: AppliedStoreInput | null;
  /** 複数商品（商品ごとに当落）の抽選で、応募する商品の明細ID（Stage 7M）。1件以上 */
  itemIds?: string[];
}

export interface AppliedStoreInput {
  id: string | null;
  name: string;
  prefecture: string;
}

const appliedStoreSchema = z.object({ id: z.uuid().nullable(), name: z.string().trim().max(80), prefecture: z.string().trim().max(10).default("") });

/**
 * 応募時に入力した店舗を、店舗マスターへ登録する（Stage 7N）。応募の記録が成功した後にだけ呼ぶ。
 *  - 同じ系列に同じ店舗（表記揺れを吸収: 全半角・空白・系列名の接頭・末尾の「店」）があれば再利用し、重複登録しない。都道府県が未設定なら補う
 *  - 無ければ確認済みの正式登録として追加する。架空の名前（店舗未確認・不明 など）は登録しない
 *  - 失敗しても応募の記録は有効（応募店舗は名前だけで保持される）。戻り値は店舗ID（登録できなかったときは null）
 */
export async function registerAppliedStore(db: Db, householdId: string, chainId: string, store: { name: string; prefecture: string }, actor: string | null): Promise<string | null> {
  const name = store.name.trim();
  if (isDummyStoreName(name)) return null;
  const { data: chain } = await db.from("chains").select("name").eq("id", chainId).maybeSingle();
  const key = storeKey(name, chain?.name);
  if (!key) return null;
  const { data: rows } = await db.from("stores").select("id,name,prefecture").eq("chain_id", chainId);
  const hit = (rows ?? []).find((r) => storeKey(r.name, chain?.name) === key);
  if (hit) {
    if (!hit.prefecture && store.prefecture) await db.from("stores").update({ prefecture: store.prefecture }).eq("id", hit.id);
    return hit.id;
  }
  const { data: created, error } = await db
    .from("stores")
    .insert({ household_id: householdId, chain_id: chainId, name, prefecture: store.prefecture, is_provisional: false, updated_by_profile_id: actor })
    .select("id")
    .single();
  if (!error && created) return created.id;
  // 同時に同じ店舗が登録された場合（一意制約）は、登録済みの店舗を使う
  const { data: again } = await db.from("stores").select("id").eq("chain_id", chainId).eq("name", name).maybeSingle();
  return again?.id ?? null;
}

/** 応募の記録が成功した後に、入力された店舗をマスターへ登録して応募記録に紐づける（失敗しても応募の記録は維持） */
async function linkAppliedStore(db: Db, householdId: string, chainId: string, lotteryId: string, accountId: string, cols: { applied_store_id: string | null; applied_store_name: string; applied_store_prefecture: string } | null, actor: string | null): Promise<void> {
  if (!cols || cols.applied_store_id || !cols.applied_store_name) return;
  try {
    const id = await registerAppliedStore(db, householdId, chainId, { name: cols.applied_store_name, prefecture: cols.applied_store_prefecture }, actor);
    if (id) await db.from("applications").update({ applied_store_id: id }).eq("lottery_id", lotteryId).eq("service_account_id", accountId).eq("state", "applied");
  } catch {
    /* 店舗マスターへの登録に失敗しても、応募の記録（名前のみ）は有効 */
  }
}

/** 応募店舗の列。店舗マスターを選んだときは名前・都道府県をマスターから補い、未設定は空にする */
async function appliedStoreColumns(db: Db, chainId: string, raw: AppliedStoreInput | null | undefined): Promise<{ applied_store_id: string | null; applied_store_name: string; applied_store_prefecture: string } | null> {
  if (raw === undefined || raw === null) return null;
  const p = appliedStoreSchema.safeParse(raw);
  if (!p.success) return null;
  if (p.data.id) {
    const { data } = await db.from("stores").select("id,name,prefecture,chain_id").eq("id", p.data.id).maybeSingle();
    if (data && data.chain_id === chainId) return { applied_store_id: data.id, applied_store_name: data.name, applied_store_prefecture: data.prefecture ?? "" };
  }
  return { applied_store_id: null, applied_store_name: p.data.name, applied_store_prefecture: p.data.name ? p.data.prefecture : "" };
}

function backfillAppliedAt(opts: ApplyOptions): string | null {
  const v = opts.appliedAt;
  if (!v || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const t = new Date(`${v}:00+09:00`);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

/** 応募の記録／取消。抽選×アカウントで一意。取消しても行は残す。 */
async function setAppliedInner(
  db: Db,
  householdId: string,
  lotteryId: string,
  accountId: string,
  applied: boolean,
  actor: string | null,
  selectedItemId: string | null = null,
  opts: ApplyOptions = {},
): Promise<ServiceResult> {
  if (!uuid.safeParse(lotteryId).success || !uuid.safeParse(accountId).success) return fail("リクエストが不正です");
  if (selectedItemId !== null && !uuid.safeParse(selectedItemId).success) return fail("リクエストが不正です");
  const { data: mode } = await db.from("lotteries").select("multi_mode,chain_id").eq("id", lotteryId).maybeSingle();
  if (!mode) return fail("対象のデータが見つかりません");
  const storeCols = applied ? await appliedStoreColumns(db, mode.chain_id, opts.appliedStore) : null;
  const denied = await subScopeError(db, actor, mode.chain_id);
  if (denied) return fail(denied);
  // 応募状態を変えられるのは、操作中のプロフィール自身のアカウントだけ（他のプロフィールの応募状況は閲覧のみ）
  if (actor !== null) {
    const { data: own } = await db.from("service_accounts").select("managed_by_profile_id").eq("id", accountId).maybeSingle();
    if (!own) return fail("対象のデータが見つかりません");
    if (own.managed_by_profile_id !== actor) return fail("他のユーザーの応募状況は変更できません");
  }
  if (applied && mode.multi_mode === "choose_one") {
    if (!selectedItemId) return fail("応募する商品を選択してください");
    const { data: it } = await db.from("lottery_items").select("id").eq("id", selectedItemId).eq("lottery_id", lotteryId).maybeSingle();
    if (!it) return fail("選択した商品がこの抽選にありません");
  }
  const selected = mode.multi_mode === "choose_one" ? selectedItemId : null;
  // 商品ごとに当落の抽選: 応募した商品を記録する（指定が無ければ未指定=null のまま。全商品とは確定しない）
  let appliedItems: string[] | null = null;
  if (applied && opts.itemIds !== undefined) {
    if (mode.multi_mode !== "all" && mode.multi_mode !== "one_win") return fail("この抽選は商品を選んで応募する方式ではありません");
    const ids = [...new Set(opts.itemIds)];
    if (ids.length === 0 || !ids.every((x) => uuid.safeParse(x).success)) return fail("応募する商品を1つ以上選択してください");
    const { data: its } = await db.from("lottery_items").select("id").eq("lottery_id", lotteryId).in("id", ids);
    if ((its ?? []).length !== ids.length) return fail("選択した商品がこの抽選にありません");
    appliedItems = ids;
  }
  const state = applied ? "applied" : "cancelled";
  const { data: existing } = await db.from("applications").select("id,state").eq("lottery_id", lotteryId).eq("service_account_id", accountId).maybeSingle();
  if (existing) {
    if (existing.state === state) return ok(undefined);
    const { error } = await db
      .from("applications")
      .update({ state, ...(storeCols ?? {}), ...(applied && selected ? { selected_item_id: selected } : {}), ...(appliedItems ? { applied_item_ids: appliedItems } : {}), ...(applied && opts.backfill ? { applied_at: backfillAppliedAt(opts) } : {}), updated_by_profile_id: actor })
      .eq("id", existing.id);
    return error ? fail(mapDbError(error)) : ok(undefined);
  }
  if (!applied) return ok(undefined);
  const { data: lot } = await db.from("lotteries").select("chain_id").eq("id", lotteryId).maybeSingle();
  const { data: acc } = await db.from("service_accounts").select("chain_id,active").eq("id", accountId).maybeSingle();
  if (!lot || !acc || lot.chain_id !== acc.chain_id || !acc.active) return fail("この抽選に応募できるアカウントではありません");
  const { error } = await db.from("applications").insert({
    household_id: householdId, lottery_id: lotteryId, service_account_id: accountId, applied_at: opts.backfill ? backfillAppliedAt(opts) : nowIso(), state: "applied", selected_item_id: selected, ...(appliedItems ? { applied_item_ids: appliedItems } : {}), updated_by_profile_id: actor, ...(storeCols ?? {}),
  });
  return error ? fail(mapDbError(error)) : ok(undefined);
}

/** 応募の記録／取消（店舗選択式は、応募の記録が成功した後に入力店舗を店舗マスターへ登録する） */
async function setAppliedCore(db: Db, householdId: string, lotteryId: string, accountId: string, applied: boolean, actor: string | null, selectedItemId: string | null = null, opts: ApplyOptions = {}): Promise<ServiceResult> {
  const r = await setAppliedInner(db, householdId, lotteryId, accountId, applied, actor, selectedItemId, opts);
  if (r.ok && applied && opts.appliedStore?.name?.trim() && !opts.appliedStore.id) {
    const { data: lot } = await db.from("lotteries").select("chain_id").eq("id", lotteryId).maybeSingle();
    if (lot) {
      const cols = await appliedStoreColumns(db, lot.chain_id, opts.appliedStore);
      await linkAppliedStore(db, householdId, lot.chain_id, lotteryId, accountId, cols, actor);
    }
  }
  return r;
}

async function setResultCore(db: Db, applicationId: string, result: ResultStatus, actor: string | null): Promise<ServiceResult> {
  const r = z.enum(["pending", "won", "lost", "unknown"]).safeParse(result);
  if (!r.success || !uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  // 複数商品抽選は商品別の当落(setItemResults)で登録する（集計値を直接書き換えない）
  const { data: target } = await db.from("applications").select("lotteries(multi_mode)").eq("id", applicationId).maybeSingle();
  const lot = target?.lotteries as { multi_mode: string } | { multi_mode: string }[] | null | undefined;
  const mode = Array.isArray(lot) ? lot[0]?.multi_mode : lot?.multi_mode;
  if (mode && mode !== "single") return fail("複数商品の抽選は商品ごとに当落を登録してください");
  const { data, error } = await db
    .from("applications")
    .update({ result_status: r.data, result_confirmed_at: r.data === "pending" ? null : nowIso(), updated_by_profile_id: actor })
    .eq("id", applicationId)
    .select("id")
    .maybeSingle();
  if (error) return fail(mapDbError(error));
  return data ? ok(undefined) : fail("対象のデータが見つかりません");
}

/** 購入手続き済み／購入済み。購入済みは DB 関数が原子的・冪等に購入記録を1件だけ作る。 */
/**
 * 受取日（2026-12）: 当選の受取を後日に記録したとき、指定した受取日を購入記録の日付にする（収支・BOXコレクションの購入日は購入記録の日付から決まる）。
 * 抽選から作った購入記録（source_kind=lottery）だけ。日本時間の正午の時刻で保存し、月をまたいでも受取日の月に集計される。システムの作成・更新日時とは別。
 * BOXコレクションのロットの取得日は明細の同期（box_sync_purchase_item）で決まるため、明細に触れて同期させる。
 */
export async function alignLotteryPurchaseDate(db: Db, where: { applicationId?: string; purchaseId?: string }, day: string, actor: string | null): Promise<ServiceResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return fail("受取日の形式が正しくありません");
  let q = db.from("purchases").select("id,purchased_at,purchased_date,source_kind").eq("source_kind", "lottery");
  q = where.applicationId ? q.eq("application_id", where.applicationId) : q.eq("id", where.purchaseId ?? "");
  const { data: pu, error } = await q.maybeSingle();
  if (error) return fail(mapDbError(error));
  if (!pu) return ok(undefined);
  const cur = pu.purchased_at ? new Date(new Date(pu.purchased_at).getTime() + 9 * 3_600_000).toISOString().slice(0, 10) : pu.purchased_date;
  if (cur === day) return ok(undefined);
  const { error: e1 } = await db.from("purchases").update({ purchased_at: new Date(`${day}T12:00:00+09:00`).toISOString(), purchased_date: null, updated_by_profile_id: actor }).eq("id", pu.id);
  if (e1) return fail(mapDbError(e1));
  const { error: e2 } = await db.from("purchase_items").update({ updated_by_profile_id: actor }).eq("purchase_id", pu.id);
  return e2 ? fail(mapDbError(e2)) : ok(undefined);
}

const jstDayOf = (d: Date): string => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

export async function setFulfillment(db: Db, applicationId: string, fulfillment: FulfillmentStatus, actor: string | null, quantities?: Record<string, number>, receivedOn?: string): Promise<ServiceResult> {
  const f = z.enum(["procedure_done", "purchased"]).safeParse(fulfillment);
  if (!f.success || !uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  if (receivedOn !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(Date.parse(`${receivedOn}T00:00:00Z`)))) return fail("受取日の形式が正しくありません");
  if (receivedOn !== undefined && receivedOn > jstDayOf(new Date())) return fail("受取日に未来の日付は指定できません");
  // 実際に購入した数量（2026-12）: 抽選の商品の明細ID → 0〜9999 の整数。上限（抽選の数量）・対象の明細の確認は DB 関数が行う
  const q = quantities === undefined ? null : z.record(z.uuid(), z.number().int().min(0).max(9999)).safeParse(quantities);
  if (q && !q.success) return fail("購入数量が正しくありません");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  if (f.data === "purchased") {
    const { error } = await (db as unknown as { rpc: (n: string, a: object) => Promise<{ error: { code?: string; message: string } | null }> }).rpc("mark_purchased", { p_application_id: applicationId, p_actor: actor as string, ...(q?.success ? { p_quantities: q.data } : {}) });
    if (error && error.code === "22023" && String(error.message).includes("invalid quantities")) return fail("購入数量が正しくありません（抽選の数量以下で、1つ以上の商品を購入した数量にしてください）");
    if (error) return fail(mapDbError(error as never));
    // 受取日を指定した記録（後日の記録）: 購入記録の日付を受取日にする（収支・コレクションの購入日も一致する）
    if (receivedOn !== undefined) {
      const al = await alignLotteryPurchaseDate(db, { applicationId }, receivedOn, actor);
      if (!al.ok) return fail(`受取は記録しましたが、日付を受取日にできませんでした（${al.error}）。購入記録から日付を直してください`);
    }
    return ok(undefined);
  }
  const { data, error } = await db
    .from("applications")
    .update({ fulfillment_status: "procedure_done", procedure_completed_at: nowIso(), updated_by_profile_id: actor })
    .eq("id", applicationId)
    .eq("result_status", "won")
    .eq("fulfillment_status", "none")
    .select("id")
    .maybeSingle();
  if (error) return fail(mapDbError(error));
  return ok(void data);
}

/**
 * 当選の辞退（2026-12）。当選・未受取の応募だけ。受取状態を declined にし、購入記録・収支は作らない。
 * 辞退の記録（応募・抽選・系列・店舗・辞退した利用者・操作した人・日時）を award_declines に残す（次回以降のペナルティの確認のため履歴を保持）。
 */
export async function declineAward(db: Db, applicationId: string, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  const { error } = await (db as unknown as { rpc: (n: string, a: object) => Promise<{ error: { code?: string; message: string } | null }> }).rpc("decline_award", { p_application_id: applicationId, p_actor: actor });
  if (!error) return ok(undefined);
  if (error.code === "23514") return fail("受取（購入）を記録済みの当選は辞退にできません。購入履歴から修正してください");
  if (error.code === "22023") return fail("当選していない応募は辞退にできません");
  return fail(mapDbError(error as never));
}

/** 辞退の取り消し（誤操作の修正）。受取状態を辞退の前に戻す。辞退の記録は消さず、取り消した日時を残す */
export async function undoDeclineAward(db: Db, applicationId: string, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  const { error } = await (db as unknown as { rpc: (n: string, a: object) => Promise<{ error: { code?: string; message: string } | null }> }).rpc("undo_award_decline", { p_application_id: applicationId, p_actor: actor });
  return error ? fail(mapDbError(error as never)) : ok(undefined);
}

/**
 * 直前に記録した購入手続き／受取の取り消し（スワイプ操作のUndo用）。受取済みで自動作成された購入記録も、直後（5分以内）で金額が未入力のときだけ戻す。
 * それ以外（時間が経った・金額を入力した・売却の原価に使われた）は取り消せず、履歴を保持する。
 */
export async function revertFulfillment(db: Db, applicationId: string, to: "none" | "procedure_done", actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(applicationId).success || !z.enum(["none", "procedure_done"]).safeParse(to).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  const { error } = await db.rpc("revert_fulfillment", { p_application_id: applicationId, p_actor: actor as string, p_to: to });
  if (!error) return ok(undefined);
  if (error.code === "23514") return fail("時間が経っているか、購入記録が編集されているため取り消せません。購入履歴から修正してください");
  return fail(mapDbError(error));
}

/** 「今回だけ」スルー。実行プロフィールにのみ作用し、他プロフィールへ伝播しない。 */
export async function setLotterySkip(db: Db, householdId: string, profileId: string, lotteryId: string, skip: boolean, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(profileId).success || !uuid.safeParse(lotteryId).success) return fail("リクエストが不正です");
  const denied = await subScopeError(db, profileId, await chainOfLottery(db, lotteryId));
  if (denied) return fail(denied);
  const { data: existing } = await db.from("skip_rules").select("id").eq("profile_id", profileId).eq("scope_type", "lottery").eq("lottery_id", lotteryId).maybeSingle();
  if (skip && !existing) {
    const { error } = await db.from("skip_rules").insert({ household_id: householdId, profile_id: profileId, scope_type: "lottery", lottery_id: lotteryId, updated_by_profile_id: actor });
    return error ? fail(mapDbError(error)) : ok(undefined);
  }
  if (!skip && existing) {
    const { error } = await db.from("skip_rules").delete().eq("id", existing.id);
    return error ? fail(mapDbError(error)) : ok(undefined);
  }
  return ok(undefined);
}

// ------------------------------------------------------------------ 購入履歴（抽選外も入力可）

export async function addManualPurchase(db: Db, householdId: string, raw: ManualPurchaseInput, actor: string | null): Promise<ServiceResult<{ id: string }>> {
  const p = manualPurchaseSchema.safeParse(raw);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "入力内容を確認してください");
  const v = p.data;
  if (v.time && !v.date) return fail("時刻を入れる場合は日付も入力してください");
  const { data, error } = await db
    .from("purchases")
    .insert({
      household_id: householdId,
      store_id: v.storeId || null,
      buyer_profile_id: actor,
      purchased_at: v.date && v.time ? new Date(`${v.date}T${v.time}:00+09:00`).toISOString() : null,
      purchased_date: v.date && !v.time ? v.date : null,
      channel: v.channel,
      source_kind: "manual",
      note: v.note,
      updated_by_profile_id: actor,
    })
    .select("id")
    .single();
  if (error) return fail(mapDbError(error));
  const { error: iErr } = await db.from("purchase_items").insert(
    v.items.map((i) => ({
      household_id: householdId,
      purchase_id: data.id,
      product_id: i.productId || null,
      quantity: i.quantity,
      unit: i.unit,
      amount_paid: i.amountPaid,
      updated_by_profile_id: actor,
    })),
  );
  if (iErr) return fail(mapDbError(iErr));
  return ok({ id: data.id });
}

// ------------------------------------------------------------------ 複数商品抽選: 商品別の当落
const itemResultsSchema = z
  .array(z.object({ itemId: z.uuid(), result: z.enum(["pending", "won", "lost", "unknown"]) }))
  .min(1)
  .max(20);

/**
 * 商品別の当落を登録する（B/C/D方式）。DB関数が方式のルール（Cは当選1商品まで、Dは選択商品のみ）を検証し、
 * 応募全体の当落（集計値）を再計算する。購入済みの応募は変更できない。
 */
async function setItemResultsCore(
  db: Db,
  applicationId: string,
  results: { itemId: string; result: ResultStatus }[],
  actor: string | null,
): Promise<ServiceResult> {
  const r = itemResultsSchema.safeParse(results);
  if (!r.success || !uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  const { error } = await db.rpc("set_item_results", {
    p_application_id: applicationId,
    p_results: r.data.map((x) => ({ item_id: x.itemId, result: x.result })) as never,
    p_actor: actor as string,
  });
  return error ? fail(mapDbError(error)) : ok(undefined);
}


/**
 * 応募済み・当選にした抽選は、要チェックにする（Stage 5Y）。既に★なら何もしない（冪等・上書きしない）。
 * 応募の取消・落選・購入済み・受取済みでも★は自動では外さない（利用者が手動で外す）。★は抽選の設定で、プロフィール別の応募・当落とは独立。
 * ★の付与に失敗しても、応募・当落の記録は成功のまま（★は後から手動で付けられる）。
 */
async function autoManageLottery(db: Db, lotteryId: string, actor: string | null): Promise<void> {
  const { data: lot } = await db.from("lotteries").select("household_id").eq("id", lotteryId).maybeSingle();
  if (!lot) return;
  const { data: cur } = await db.from("lottery_management").select("is_managed").eq("lottery_id", lotteryId).maybeSingle();
  if (cur?.is_managed) return;
  await db.from("lottery_management").upsert({ lottery_id: lotteryId, household_id: lot.household_id, is_managed: true, managed_source: "manual", managed_at: nowIso(), reviewed_at: nowIso(), updated_by_profile_id: actor }, { onConflict: "lottery_id" });
  await db.from("lotteries").update({ is_new: false }).eq("id", lotteryId);
}

async function lotteryOfApplication(db: Db, applicationId: string): Promise<string | null> {
  const { data } = await db.from("applications").select("lottery_id").eq("id", applicationId).maybeSingle();
  return data?.lottery_id ?? null;
}

export async function setApplied(db: Db, householdId: string, lotteryId: string, accountId: string, applied: boolean, actor: string | null, selectedItemId: string | null = null, opts: ApplyOptions = {}): Promise<ServiceResult> {
  const r = await setAppliedCore(db, householdId, lotteryId, accountId, applied, actor, selectedItemId, opts);
  if (r.ok && applied) await autoManageLottery(db, lotteryId, actor).catch(() => undefined);
  return r;
}

/**
 * 応募店舗の変更（店舗選択式の抽選。応募後も変更できる）。この応募記録（プロフィール）の店舗だけを変え、他のプロフィールの応募店舗には触れない。
 * すでに作られた購入記録の店舗は変えない（受取時点の店舗を履歴として残す）。名前が空なら未設定に戻す。
 */
export async function setAppliedStore(db: Db, applicationId: string, store: AppliedStoreInput | null, actor: string | null): Promise<ServiceResult> {
  if (!uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  const { data: app } = await db.from("applications").select("id,service_account_id,lotteries(chain_id,store_mode)").eq("id", applicationId).maybeSingle();
  // 変更できるのは自分（操作中のプロフィール）の応募だけ。他のプロフィールの応募店舗は変えられない
  if (app && actor !== null) {
    const { data: own } = await db.from("service_accounts").select("managed_by_profile_id").eq("id", app.service_account_id).maybeSingle();
    if (!own || own.managed_by_profile_id !== actor) return fail("他のユーザーの応募店舗は変更できません");
  }
  const lot = app?.lotteries as { chain_id: string; store_mode: string } | { chain_id: string; store_mode: string }[] | null | undefined;
  const l = Array.isArray(lot) ? lot[0] : lot;
  if (!app || !l) return fail("対象のデータが見つかりません");
  if (l.store_mode !== "select_on_apply") return fail("この抽選は応募時に店舗を選ぶ方式ではありません");
  const cols = (await appliedStoreColumns(db, l.chain_id, store ?? { id: null, name: "", prefecture: "" })) ?? { applied_store_id: null, applied_store_name: "", applied_store_prefecture: "" };
  const { error } = await db.from("applications").update({ ...cols, updated_by_profile_id: actor }).eq("id", applicationId);
  if (error) return fail(mapDbError(error));
  // 入力した店舗を店舗マスターへ登録（既存なら再利用）。失敗しても応募店舗（名前）は保存済み
  if (cols.applied_store_name && !cols.applied_store_id) {
    try {
      const { data: hh } = await db.from("applications").select("household_id,lottery_id,service_account_id").eq("id", applicationId).maybeSingle();
      if (hh) {
        const id = await registerAppliedStore(db, hh.household_id, l.chain_id, { name: cols.applied_store_name, prefecture: cols.applied_store_prefecture }, actor);
        if (id) await db.from("applications").update({ applied_store_id: id }).eq("id", applicationId);
      }
    } catch {
      /* 応募店舗は名前のみで有効 */
    }
  }
  return ok(undefined);
}

export async function setResult(db: Db, applicationId: string, result: ResultStatus, actor: string | null): Promise<ServiceResult> {
  // 辞退した当選（2026-12）は、辞退を取り消してから結果を変える（辞退の記録と当落を食い違わせない）
  if (result !== "won" && uuid.safeParse(applicationId).success) {
    const { data: cur } = await db.from("applications").select("fulfillment_status").eq("id", applicationId).maybeSingle();
    if (cur?.fulfillment_status === "declined") return fail("辞退した当選です。結果を変更するときは、抽選の詳細で辞退を取り消してください");
  }
  const r = await setResultCore(db, applicationId, result, actor);
  if (r.ok && result === "won") {
    const lid = await lotteryOfApplication(db, applicationId);
    if (lid) await autoManageLottery(db, lid, actor).catch(() => undefined);
  }
  return r;
}

/**
 * 応募した商品の変更（Stage 7M）。複数商品（商品ごとに当落）の抽選で、現在のプロフィール自身の応募だけが対象。
 * 当落が登録済みの商品は外せない。全商品を外すと応募を取り消す（応募済みタブから外れる）。他のプロフィールの応募は変えない。
 */
export async function setAppliedItems(db: Db, applicationId: string, itemIds: string[], actor: string | null): Promise<ServiceResult> {
  const p = z.array(z.uuid()).max(30).safeParse([...new Set(itemIds)]);
  if (!p.success || !uuid.safeParse(applicationId).success) return fail("リクエストが不正です");
  const denied = await applicationAccessError(db, actor, applicationId);
  if (denied) return fail(denied);
  const { error } = await db.rpc("set_applied_items", { p_application_id: applicationId, p_item_ids: p.data, p_actor: actor as string });
  if (error) {
    const msg = String(error.message ?? "");
    if (msg.includes("item has a result")) return fail("当落が登録済みの商品は外せません");
    if (msg.includes("already in purchase flow")) return fail("購入手続きに進んでいるため変更できません");
    return fail(mapDbError(error));
  }
  return ok(undefined);
}

export async function setItemResults(db: Db, applicationId: string, results: { itemId: string; result: ResultStatus }[], actor: string | null): Promise<ServiceResult> {
  const r = await setItemResultsCore(db, applicationId, results, actor);
  if (r.ok && results.some((x) => x.result === "won")) {
    const lid = await lotteryOfApplication(db, applicationId);
    if (lid) await autoManageLottery(db, lid, actor).catch(() => undefined);
  }
  return r;
}

// ------------------------------------------------------------------ プロフィール（表示名・色・マーク・通知先）
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const profileSettingsSchema = z.object({
  label: z.string().trim().min(1, "表示名を入力してください").max(20, "表示名は20文字以内です"),
  color: z.enum(["blue", "green", "purple", "pink", "teal"]),
  colorHex: hex.nullable(),
  iconMark: z.string().trim().min(1).max(20),
  /** null=本人のみ / 空配列=通知なし */
  notifyRecipientIds: z.array(z.uuid()).max(10).nullable(),
  /** メイン／サブ。未指定=変更しない */
  kind: z.enum(["main", "sub"]).optional(),
  /** サブの対象系列。kind が sub のときだけ使い、指定した系列に置き換える（履歴は変えない）。未指定=変更しない */
  targetChainIds: z.array(z.uuid()).max(200).optional(),
  /** サブの紐づけ先メインユーザー（Stage 6J）。null=解除、未指定=変更しない。kind が main のときは常に解除される */
  mainProfileId: z.uuid().nullable().optional(),
});
export type ProfileSettingsInput = z.input<typeof profileSettingsSchema>;

/**
 * ユーザーの表示順を保存する（profiles.sort_order。プロフィールID・応募・当落には触れない）。
 * ids は有効なユーザー全員を並べた順。足りない・余計・重複があれば保存しない。無効なユーザーは末尾の番号に回す。
 */
export async function reorderProfiles(db: Db, ids: string[], actor: string | null): Promise<ServiceResult> {
  if (!Array.isArray(ids) || ids.some((i) => !uuid.safeParse(i).success) || new Set(ids).size !== ids.length) return fail("リクエストが不正です");
  const { data: all } = await db.from("profiles").select("id,active");
  const active = (all ?? []).filter((p) => p.active).map((p) => p.id);
  if (active.length !== ids.length || !active.every((i) => ids.includes(i))) return fail("ユーザーの一覧が最新ではありません。画面を開き直してください");
  for (const [i, id] of ids.entries()) {
    const { error } = await db.from("profiles").update({ sort_order: i + 1, updated_by_profile_id: actor }).eq("id", id);
    if (error) return fail(mapDbError(error));
  }
  return ok(undefined);
}

/** サブの対象系列（許可リストの系列行）を指定のものだけに置き換える。除外（block）と重なる系列は指定できない。店舗単位の設定には触れない */
async function replaceTargetChains(db: Db, profileId: string, chainIds: string[], actor: string | null): Promise<ServiceResult> {
  const want = [...new Set(chainIds)];
  const { data: existing, error } = await db.from("profile_target_rules").select("id,chain_id,store_id,mode,household_id").eq("profile_id", profileId);
  if (error) return fail(mapDbError(error));
  const rows = existing ?? [];
  if (rows.some((r) => r.store_id === null && r.mode === "block" && want.includes(r.chain_id))) return fail("除外に設定している系列は、サブの対象系列にできません");
  if (want.length > 0) {
    const { data: found } = await db.from("chains").select("id").in("id", want);
    if ((found ?? []).length !== want.length) return fail("系列が見つかりません");
  }
  const chainAllow = rows.filter((r) => r.store_id === null && r.mode === "allow");
  const remove = chainAllow.filter((r) => !want.includes(r.chain_id)).map((r) => r.id);
  if (remove.length > 0) {
    const { error: dErr } = await db.from("profile_target_rules").delete().in("id", remove);
    if (dErr) return fail(mapDbError(dErr));
  }
  const have = new Set(chainAllow.map((r) => r.chain_id));
  const householdId = rows[0]?.household_id ?? (await currentHouseholdId(db));
  if (!householdId) return fail("世帯が見つかりません");
  for (const chainId of want.filter((c) => !have.has(c))) {
    const { error: iErr } = await db.from("profile_target_rules").insert({ household_id: householdId, profile_id: profileId, chain_id: chainId, store_id: null, mode: "allow", updated_by_profile_id: actor });
    if (iErr) return fail(mapDbError(iErr));
  }
  return ok(undefined);
}

export async function updateProfileSettings(db: Db, profileId: string, raw: ProfileSettingsInput, actor: string | null): Promise<ServiceResult> {
  const p = profileSettingsSchema.safeParse(raw);
  if (!p.success || !uuid.safeParse(profileId).success) return fail(p.success ? "リクエストが不正です" : (p.error.issues[0]?.message ?? "入力内容を確認してください"));
  const v = p.data;
  const { data: all } = await db.from("profiles").select("id,active");
  const valid = new Set((all ?? []).filter((x) => x.active).map((x) => x.id));
  if (v.notifyRecipientIds?.some((id) => !valid.has(id))) return fail("通知先に無効なユーザーが含まれています");
  const initial = Array.from(v.label)[0] ?? "A";
  const { data: before } = await db.from("profiles").select("kind,main_profile_id").eq("id", profileId).maybeSingle();
  if (!before) return fail("対象のデータが見つかりません");
  const nextKind = v.kind ?? (before.kind === "sub" ? "sub" : "main");
  // メイン／サブの紐づけ: サブだけが、同一世帯の有効なメインに紐づけられる（サブ同士・自分自身は不可）。メインへ戻すと解除。紐づくサブがいるメインはサブにできない
  const { data: kinds } = await db.from("profiles").select("id,kind,active,label,main_profile_id");
  const lite = (kinds ?? []).map((k) => ({ id: k.id, kind: k.kind === "sub" ? ("sub" as const) : ("main" as const), active: k.active, label: k.label, linkedMainId: k.main_profile_id }));
  if (nextKind === "sub" && before.kind !== "sub" && lite.some((k) => k.linkedMainId === profileId)) return fail("紐づくサブユーザーがいるため、サブにできません。先にサブの紐づけを解除してください");
  let nextMain: string | null | undefined = undefined;
  if (nextKind === "main") nextMain = null;
  else if (v.mainProfileId !== undefined) {
    const chk = validateLink(lite.map((k) => (k.id === profileId ? { ...k, kind: "sub" as const } : k)), profileId, v.mainProfileId);
    if (!chk.ok) return fail(chk.error);
    nextMain = v.mainProfileId;
  }
  // 対象系列の置き換えは、応募・当落などの履歴には触れない（プロフィール単位の設定だけ）。メインへ戻すときは、対象系列の許可リストを外して全系列に戻す
  if (nextKind === "sub" && v.targetChainIds) {
    const r = await replaceTargetChains(db, profileId, v.targetChainIds, actor);
    if (!r.ok) return r;
  } else if (nextKind === "main" && before.kind === "sub") {
    const r = await replaceTargetChains(db, profileId, [], actor);
    if (!r.ok) return r;
  }
  const { data, error } = await db
    .from("profiles")
    .update({
      kind: nextKind,
      ...(nextMain !== undefined ? { main_profile_id: nextMain } : {}),
      label: v.label,
      initial,
      color: v.color,
      color_hex: v.colorHex,
      icon_mark: v.iconMark,
      notify_recipient_ids: v.notifyRecipientIds,
      updated_by_profile_id: actor,
    })
    .eq("id", profileId)
    .select("id")
    .maybeSingle();
  if (error) return fail(error.code === "23505" ? "同じ表示名のユーザーが既にいます" : mapDbError(error));
  return data ? ok(undefined) : fail("対象のデータが見つかりません");
}

/**
 * 抽選形態を手動で設定・解除する（Stage 8F-6）。手動の設定は、AI・収集・再解析が上書きしない。form=null で設定を解除する（構造からの判別に戻る）。
 * 店舗の指定方式（store_mode）・応募・当選・購入・通知・期限は変更しない。分類の記録だけを変える。
 */
export async function setLotteryForm(db: Db, lotteryId: string, form: FormDecl["form"] | null, actor: string | null): Promise<ServiceResult<void>> {
  if (!uuid.safeParse(lotteryId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  if (form !== null && !["store_select", "store_independent", "other"].includes(form)) return fail("抽選形態が不正です");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい列は生成型に含まれない場合がある
  const { error, data } = await (db as any).from("lotteries").update(form === null ? { lottery_form: null, lottery_form_source: null } : { lottery_form: form, lottery_form_source: "manual" }).eq("id", lotteryId).select("id");
  if (error) return fail(mapDbError(error));
  if (!data || data.length === 0) return fail("対象のデータが見つかりません");
  // 分類が変わったので、この抽選に関する承認待ちのグループ候補は無効にする（次の判定で、新しい分類にもとづいて出し直す）。応募・当選・購入の記録には触れない
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に含まれない場合がある
  const pend = await (db as any).from("lottery_group_proposals").select("id,proposal_key").eq("status", "pending").or(`subject_lottery_id.eq.${lotteryId},lottery_ids.cs.{${lotteryId}}`);
  // 同じ組の候補を新しい分類で出し直せるよう、無効にした候補のキーを退避する（一意キーの衝突を避ける）
  for (const p of (pend.data ?? []) as { id: string; proposal_key: string }[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any).from("lottery_group_proposals").update({ status: "superseded", decision_note: "form_changed", proposal_key: `${p.proposal_key}~fc${Date.now()}` }).eq("id", p.id).eq("status", "pending");
  }
  return ok(undefined);
}
