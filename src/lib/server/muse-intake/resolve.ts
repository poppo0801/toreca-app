/**
 * I5: Muse取込の保留解消（例外処理）。自動本登録が通常経路で、人の承認は保留・仮登録の解消だけ（通常経路はここの操作を待たない）。
 *  - 一覧は軽い列だけ（提案本文 fields・候補の草稿全体は読まない。草稿は museAuto だけを JSON パスで取る）。詳細は1件だけ fields を読む。
 *  - 承認（approve_with_edits）: edits を人の確認済みの値として反映し、I3と同じ登録サービス（registerInput→saveLottery）で1件だけ登録して候補に lottery_id を結ぶ。
 *    登録済み・重複・取り消し済みの案件は再登録しない（再承認・再送で二重登録しない）。AIの元の値は書き換えない（修正は registration_proposal_reviews.edits に別に残す）。
 *  - 却下・保留: 既存のレビュー記録（追記専用）に残すだけ。抽選は登録しない。
 *  - 認可: 呼び出し側の利用者セッション（RLS・世帯の構成員）で提案・候補を読み、管理者プロフィールだけが操作できる。登録の書き込みはサービス権限（世帯は利用者の世帯に固定）。
 * 提案本文・URL全体はログに出さない。
 */
import { autoDedupeKey } from "@/lib/lottery-dedupe-key";
import { isAdminProfile } from "@/lib/server/collector/admin-guard";
import type { Db } from "@/lib/server/lottery-service";
import { FIELD_KEYS } from "@/lib/judgment/xsource/lottery-fields";
import { buildInput, recordsOf, registerInput, resolveMasters, RouteContext, type CandRow, type MuseAutoRecord } from "./register";
import type { MuseField, ValidItem } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表・列は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);

// 既存レビュー（proposals/review）と同じ上限。その部品の入口は静的テストで固定されているため、依存せず複製する
const MAX_EDIT_FIELDS = 30;
const MAX_EDIT_CHARS = 400;

/** Muse由来の提案の識別（server/muse-intake/service.ts が保存する値） */
export const MUSE_MODEL_ID = "muse";

export interface MuseBrief { chain: string | null; store: string | null; product: string | null; applyStart: string | null; deadline: string | null; resultAt: string | null }
type BriefCols = { f_chain: MuseField | null; f_store: MuseField | null; f_product: MuseField | null; f_start: MuseField | null; f_deadline: MuseField | null; f_result: MuseField | null };
const BRIEF_SELECT = "f_chain:fields->chain,f_store:fields->store,f_product:fields->product,f_start:fields->apply_start,f_deadline:fields->deadline,f_result:fields->result_at"; // 必要な項目だけ（fields 全体は読まない）
const briefOf = (x: Partial<BriefCols>): MuseBrief => ({ chain: x.f_chain?.value ?? null, store: x.f_store?.value ?? null, product: x.f_product?.value ?? null, applyStart: x.f_start?.value ?? null, deadline: x.f_deadline?.value ?? null, resultAt: x.f_result?.value ?? null });

export interface MuseHeldRow {
  proposalId: string;
  candidateId: string;
  key: string;
  version: number;
  decision: string;
  verified: boolean;
  heldReasons: string[];
  itemLabel: string;
  judgedAt: string;
  /** カード表示用の要点（店舗・系列・商品・応募期間・発表。値のみ。不明は null） */
  brief: MuseBrief;
  /** 候補に結び付いた抽選（登録済みの照合） */
  lotteryId: string | null;
  /** 本登録・重複スキップ・取り消し済みなど（あれば保留解消の対象外） */
  doneAction: MuseAutoRecord["action"] | null;
}

/** 保留解消の画面・操作の許可。既定OFF（本番有効化は別承認）。MUSE_REVIEW=on のときだけ */
export const museReviewEnabled = (env: Record<string, string | undefined> = process.env): boolean => env.MUSE_REVIEW === "on" && env.PROPOSAL_KILL !== "1";

const DONE: ReadonlySet<string> = new Set(["registered", "duplicate_skipped", "cancelled"]);

/** 保留・仮登録の一覧（現行の版のみ・件数上限あり・軽い列のみ）。本登録済みなどは含めない */
export async function listMuseHeld(db: Db, householdId: string, limit = 50): Promise<MuseHeldRow[]> {
  const n = Math.min(Math.max(1, Math.floor(limit)), 100);
  const p = await t(db, "registration_proposals")
    .select(`id,candidate_id,proposal_key,version,decision,verified,held_reasons,item_label,judged_at,${BRIEF_SELECT}`)
    .eq("household_id", householdId).eq("model_id", MUSE_MODEL_ID).is("superseded_at", null).in("decision", ["register", "tentative"])
    .order("judged_at", { ascending: false }).limit(n);
  if (p.error || !Array.isArray(p.data) || p.data.length === 0) return [];
  const props = p.data as ({ id: string; candidate_id: string; proposal_key: string; version: number; decision: string; verified: boolean; held_reasons: string[]; item_label: string; judged_at: string } & Partial<BriefCols>)[];
  const ids = [...new Set(props.map((x) => x.candidate_id))];
  const c = await t(db, "collection_candidates").select("id,lottery_id,muse_auto:draft->museAuto").eq("household_id", householdId).in("id", ids);
  const byId = new Map<string, { lottery_id: string | null; muse_auto: Record<string, MuseAutoRecord> | null }>((((c.data ?? []) as { id: string; lottery_id: string | null; muse_auto: Record<string, MuseAutoRecord> | null }[])).map((r) => [r.id, r]));
  const rows: MuseHeldRow[] = [];
  for (const x of props) {
    const cand = byId.get(x.candidate_id);
    const rec = cand?.muse_auto?.[x.proposal_key] ?? null;
    if (rec && DONE.has(rec.action)) continue;
    // 登録済みの抽選に紐付いた候補（Museの記録が無い）は、保留として残さない（既存の保留分も次の表示で解消される）
    if (cand?.lottery_id && Object.keys(cand.muse_auto ?? {}).length === 0) continue;
    rows.push({ proposalId: x.id, candidateId: x.candidate_id, key: x.proposal_key, version: x.version, decision: x.decision, verified: x.verified, heldReasons: x.held_reasons ?? [], itemLabel: x.item_label, judgedAt: x.judged_at, brief: briefOf(x), lotteryId: cand?.lottery_id ?? null, doneAction: null });
  }
  return dropRegisteredMatches(db, householdId, rows);
}

/**
 * 登録済みの抽選と一致する保留提案を表示対象から外す（既存データ分も含む。再送や人の承認を前提にしない）。
 * 同一URL・店舗別案件（1候補に複数店舗の提案）では、候補の lottery_id は1件しか指さないため、提案ごとに登録キー（auto_dedupe_key）で照合する。
 * 照合できなかった提案は残す（登録済みと断定できないものを隠さない）。件数は呼び出し側が返り値の長さで数えるため、画面の実カード数と一致する。
 */
export async function dropRegisteredMatches(db: Db, householdId: string, rows: MuseHeldRow[], now = new Date()): Promise<MuseHeldRow[]> {
  if (rows.length === 0) return rows;
  try {
    const fr = await t(db, "registration_proposals").select(PROP_COLS).eq("household_id", householdId).in("id", rows.map((r) => r.proposalId));
    const props = new Map<string, PropRow>(((fr.data ?? []) as PropRow[]).map((p) => [p.id, p]));
    const ctx = new RouteContext(db, householdId, now);
    const keyOf = new Map<string, string>();
    for (const r of rows) {
      const p = props.get(r.proposalId);
      if (!p) continue;
      try {
        const item = itemFor(p);
        const resolved = await resolveMasters(ctx, item);
        if (resolved.names.length !== 1) continue;
        const k = autoDedupeKey(buildInput(item, resolved, now));
        if (k) keyOf.set(r.proposalId, k);
      } catch { /* 照合できない提案は残す */ }
    }
    const keys = [...new Set(keyOf.values())];
    if (keys.length === 0) return rows;
    const ex = await t(db, "lotteries").select("auto_dedupe_key").eq("household_id", householdId).in("auto_dedupe_key", keys).is("archived_at", null);
    if (ex.error) return rows;
    const registered = new Set(((ex.data ?? []) as { auto_dedupe_key: string }[]).map((x) => x.auto_dedupe_key));
    return rows.filter((r) => { const k = keyOf.get(r.proposalId); return !(k && registered.has(k)); });
  } catch {
    return rows;
  }
}

export interface MuseDetailField { key: string; value: string | null; basis: string; quote: string | null; evidenceUrl: string | null }
export interface MuseDetail extends MuseHeldRow {
  sourceUrls: string[];
  fields: MuseDetailField[];
  unknowns: { what: string; why: string }[];
  /** 登録済みの照合: 候補の lottery_id と auto_dedupe_key 一致の抽選 */
  match: { candidateLotteryId: string | null; dedupeKeyLotteryId: string | null };
}

type PropRow = { id: string; candidate_id: string; proposal_key: string; version: number; decision: string; verified: boolean; held_reasons: string[]; item_label: string; judged_at: string; source_urls: string[]; fields: Record<string, MuseField>; unknowns: { what: string; why: string }[]; apply_unit: ValidItem["applyUnit"]; apply_unit_basis: ValidItem["applyUnitBasis"]; item_no: number; post_id: string | null; end_reason: string | null; fetched_at: string | null; superseded_at: string | null; model_id: string | null };
const PROP_COLS = "id,candidate_id,proposal_key,version,decision,verified,held_reasons,item_label,judged_at,source_urls,fields,unknowns,apply_unit,apply_unit_basis,item_no,post_id,end_reason,fetched_at,superseded_at,model_id";

async function loadProp(db: Db, householdId: string, proposalId: string): Promise<PropRow | null> {
  const r = await t(db, "registration_proposals").select(PROP_COLS).eq("household_id", householdId).eq("id", proposalId).limit(1).maybeSingle();
  const row = r.data as PropRow | null;
  return !r.error && row && row.model_id === MUSE_MODEL_ID ? row : null;
}

/** 提案の保存値＋人の修正から、登録フォームの入力の元になる項目を作る。修正した項目だけを人の確認済み（observed）とし、AIの推測（inferred／unknown）は昇格させない */
export function itemFor(p: PropRow, edits: Record<string, string> = {}): ValidItem {
  const fields: Record<string, MuseField> = { ...(p.fields ?? {}) };
  for (const [k, v] of Object.entries(edits)) {
    if (!v.trim()) { delete fields[k]; continue; }
    const prev = fields[k];
    fields[k] = { value: v.trim(), basis: "observed", quote: "人が確認・修正した値", evidence: null, evidence_url: prev?.evidence_url ?? null };
  }
  const urls = p.source_urls ?? [];
  return { xPostId: p.post_id, sourceUrl: urls[0] ?? null, sourceUrls: urls, title: p.item_label, itemNo: p.item_no, itemLabel: p.item_label, decision: p.decision as ValidItem["decision"], heldReasons: p.held_reasons ?? [], endReason: p.end_reason, fields, applyUnit: p.apply_unit, applyUnitBasis: p.apply_unit_basis, unknowns: p.unknowns ?? [], fetchedAt: p.fetched_at, applications: [] };
}

/** 1件の詳細（根拠の引用・証拠URL・登録済みの照合を含む）。他世帯・Muse以外・存在しない提案は null */
export async function loadMuseDetail(db: Db, householdId: string, proposalId: string, now = new Date()): Promise<MuseDetail | null> {
  const p = await loadProp(db, householdId, proposalId);
  if (!p) return null;
  const c = await t(db, "collection_candidates").select("id,lottery_id,muse_auto:draft->museAuto").eq("household_id", householdId).eq("id", p.candidate_id).limit(1).maybeSingle();
  const cand = c.data as { lottery_id: string | null; muse_auto: Record<string, MuseAutoRecord> | null } | null;
  const rec = cand?.muse_auto?.[p.proposal_key] ?? null;
  let dedupeKeyLotteryId: string | null = null;
  try {
    const ctx = new RouteContext(db, householdId, now);
    const resolved = await resolveMasters(ctx, itemFor(p));
    const key = resolved.names.length === 1 ? autoDedupeKey(buildInput(itemFor(p), resolved, now)) : null;
    if (key) {
      const ex = await t(db, "lotteries").select("id").eq("household_id", householdId).eq("auto_dedupe_key", key).is("archived_at", null).limit(1).maybeSingle();
      dedupeKeyLotteryId = (ex.data as { id: string } | null)?.id ?? null;
    }
  } catch {
    dedupeKeyLotteryId = null; // 照合できないときは未照合（登録時にも再確認する）
  }
  return {
    proposalId: p.id, candidateId: p.candidate_id, key: p.proposal_key, version: p.version, decision: p.decision, verified: p.verified, heldReasons: [...new Set([...(p.held_reasons ?? []), ...(rec?.reasons ?? [])])], itemLabel: p.item_label, judgedAt: p.judged_at,
    brief: briefOf({ f_chain: p.fields?.chain, f_store: p.fields?.store, f_product: p.fields?.product, f_start: p.fields?.apply_start, f_deadline: p.fields?.deadline, f_result: p.fields?.result_at }),
    lotteryId: cand?.lottery_id ?? null, doneAction: rec?.action ?? null, sourceUrls: p.source_urls ?? [],
    fields: Object.entries(p.fields ?? {}).filter(([k]) => !k.startsWith("_")).map(([k, f]) => ({ key: k, value: f.value ?? null, basis: f.basis, quote: f.quote ?? null, evidenceUrl: f.evidence_url ?? null })),
    unknowns: p.unknowns ?? [],
    match: { candidateLotteryId: cand?.lottery_id ?? null, dedupeKeyLotteryId },
  };
}

export type ResolveDecision = "approve_with_edits" | "hold" | "reject";
export type ResolveResult =
  | { ok: true; outcome: "registered" | "already_registered" | "duplicate_skipped" | "recorded"; lotteryId?: string }
  | { ok: false; reason: "forbidden" | "invalid" | "not_found" | "not_current" | "cancelled" | "multi_product" | "not_registered" | "failed" };

const EDIT_KEY = new Set(FIELD_KEYS);

/**
 * 保留の解消。userDb は利用者のセッション（RLS）、serviceDb は登録の書き込み用（approve のときだけ使う）。
 * approve は1提案につき最大1件の抽選。登録済み（候補の lottery_id・museAuto の registered/duplicate_skipped）なら何もせず既存の抽選を返す。
 */
export async function resolveMuseProposal(a: { userDb: Db; serviceDb: Db; householdId: string; actorProfileId: string | null; proposalId: string; decision: string; edits?: Record<string, unknown>; note?: string; now?: Date }): Promise<ResolveResult> {
  if (!(await isAdminProfile(a.userDb, a.actorProfileId))) return { ok: false, reason: "forbidden" };
  if (a.decision !== "approve_with_edits" && a.decision !== "hold" && a.decision !== "reject") return { ok: false, reason: "invalid" };
  const edits: Record<string, string> = {};
  const entries = Object.entries(a.edits ?? {});
  if (entries.length > MAX_EDIT_FIELDS) return { ok: false, reason: "invalid" };
  for (const [k, v] of entries) {
    if (!EDIT_KEY.has(k) || typeof v !== "string" || v.length > MAX_EDIT_CHARS) return { ok: false, reason: "invalid" };
    edits[k] = v.trim();
  }
  if (a.decision === "approve_with_edits" && a.edits === undefined) return { ok: false, reason: "invalid" };
  const p = await loadProp(a.userDb, a.householdId, a.proposalId); // 利用者のセッション（RLS）で読む: 他世帯の提案は見えない
  if (!p) return { ok: false, reason: "not_found" };
  if (p.superseded_at) return { ok: false, reason: "not_current" };
  const now = a.now ?? new Date();
  const note = String(a.note ?? "").slice(0, 300);

  const record = async (): Promise<boolean> => {
    // 既存のレビュー方式（追記専用・AIの値は書き換えない）。reviewed_by は利用者のセッション（auth.uid）
    const ins = await t(a.userDb, "registration_proposal_reviews").insert({ household_id: a.householdId, proposal_key: p.proposal_key, proposal_id: p.id, decision: a.decision, edits, note });
    return !ins.error;
  };
  if (a.decision !== "approve_with_edits") return (await record()) ? { ok: true, outcome: "recorded" } : { ok: false, reason: "failed" };

  // 候補はサービス権限で読み書きするが、世帯はログイン中の利用者の世帯に固定している（他世帯の候補は条件で一致しない）
  const cr = await t(a.serviceDb, "collection_candidates").select("id,lottery_id,status,draft").eq("household_id", a.householdId).eq("id", p.candidate_id).limit(1).maybeSingle();
  if (cr.error || !cr.data) return { ok: false, reason: "not_found" };
  const cand = cr.data as CandRow;
  const prior = recordsOf(cand)[p.proposal_key];
  if (prior?.action === "cancelled") return { ok: false, reason: "cancelled" }; // 取り消した登録は、人の承認でも黙って復活させない
  if ((prior?.action === "registered" || prior?.action === "duplicate_skipped") && prior.lotteryId) return { ok: true, outcome: "already_registered", lotteryId: prior.lotteryId };
  if (cand.lottery_id) return { ok: true, outcome: "already_registered", lotteryId: cand.lottery_id }; // 他の経路で登録済みの候補

  const item = itemFor(p, edits);
  const ctx = new RouteContext(a.serviceDb, a.householdId, now);
  const resolved = await resolveMasters(ctx, item);
  if (resolved.flags.includes("srv_multi_product")) return { ok: false, reason: "multi_product" }; // 1提案＝1件。商品を1つに修正してから承認する
  const input = buildInput(item, resolved, now);
  const route = await registerInput(ctx, cand, { candidateId: p.candidate_id, key: p.proposal_key, proposalId: p.id, version: p.version }, input, { by: "human_approved", reasons: ["human_approved", ...(Object.keys(edits).length ? ["human_edited"] : [])], note: `人の承認で登録（提案 v${p.version}）` });
  if (route === "held") return { ok: false, reason: "not_registered" };
  const after = await t(a.serviceDb, "collection_candidates").select("lottery_id,muse_auto:draft->museAuto").eq("household_id", a.householdId).eq("id", p.candidate_id).limit(1).maybeSingle();
  const done = (after.data as { lottery_id: string | null; muse_auto: Record<string, MuseAutoRecord> | null } | null)?.muse_auto?.[p.proposal_key];
  await record(); // 承認の記録の失敗は登録結果を覆さない（抽選と候補の紐付けが正）
  return { ok: true, outcome: route === "registered" ? "registered" : "duplicate_skipped", lotteryId: done?.lotteryId };
}
