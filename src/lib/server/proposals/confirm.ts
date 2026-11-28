/**
 * 人が確定する登録案（半自動運用の準備・PILOT_READINESS §3）。**既定OFF**（proposalConfirmEnabled）。自動の登録・変更・削除・通知はしない。
 * 人が登録案を見て、次のどれかを自分の操作で確定する:
 *  - 新規に登録: 登録案から既存の登録フォームの下書きを作る（マスターの照合・重複の警告・保存・同時実行の保護は既存の登録の経路のまま）。
 *  - 既存に結び付け: 人が選んだ登録済みの抽選に、この候補の情報源URLを追加する（既存の appendSourceUrl。抽選の確定情報は変えない）。候補は「重複」として結び付ける。
 *  - 既存の補足・更新: 結び付けたうえで、既存の抽選の編集画面で人が直す（自動では書き換えない）。
 *  - 除外・保留: 既存の候補の除外・登録案のレビュー（保留）を使う。
 * 確定の直前に、客観的な状態だけを確かめる（意味の判断は増やさない）:
 *  - 登録案が現行の版か（画面を開いた後に再評価されていないか）、候補がすでに登録・結び付け済みでないか
 *  - 照合が未了（未照合）でないか。AIが「既存と同じ・更新」と判断し検証を通っているのに新規にするときは、人の明示の確認を求める
 *  - 照合の後に、似た抽選が新たに登録されていないか（候補の検索だけ・AIは呼ばない）。あれば人に見せて、確認を求める
 * 人の確定の結果は、登録案のレビューの履歴（registration_proposal_reviews）に追記する（次の判断の材料）。
 */
import { normalizeExtraction } from "@/lib/ai/extraction";
import { buildDraft, type LotteryDraft } from "@/lib/lottery-match";
import type { AppData } from "@/types/domain";
import type { Db } from "@/lib/server/lottery-service";
import { retrieveIdentityCandidates, opportunityFromRecord, IDENTITY_LABELS, type IdentityRelation } from "@/lib/judgment/xsource/opportunity-identity";
import { loadExistingOpportunities } from "./identity-store";

type Env = Record<string, string | undefined>;
type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const LOCAL_SUPABASE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/;

/**
 * 人が確定する登録案の操作の許可（既定OFF）。PROPOSAL_CONFIRM=on と、次のどちらか:
 *  - ローカル開発（TOREMANE_ENV=local・接続先がローカルのSupabase）
 *  - 本番で利用者が承認した開始（PROPOSAL_CONFIRM_PROD_APPROVED=yes。利用者の承認前は設定しない）
 * 停止: PROPOSAL_CONFIRM=off（または未設定）・PROPOSAL_KILL
 */
export function proposalConfirmEnabled(env: Env = process.env): boolean {
  if (env.PROPOSAL_CONFIRM !== "on") return false;
  if (env.PROPOSAL_KILL === "on" || env.PROPOSAL_KILL === "1" || env.PROPOSAL_KILL === "yes") return false;
  const local = env.TOREMANE_ENV === "local" && LOCAL_SUPABASE.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "") && !env.VERCEL && !env.VERCEL_ENV;
  const prodApproved = env.VERCEL_ENV === "production" && env.PROPOSAL_CONFIRM_PROD_APPROVED === "yes";
  return local || prodApproved;
}

export interface ProposalRowForConfirm {
  id: string;
  candidate_id: string;
  proposal_key: string;
  version: number;
  decision: string;
  verified: boolean;
  superseded_at: string | null;
  fields: Record<string, { value?: string | null; quote?: string | null; identity?: { relation: IdentityRelation; targetId: string | null; action: string; verified: boolean; pending?: string; candidates?: { id: string }[]; at?: string } }>;
  /** この版の判断（照合を含む）の時刻 */
  judged_at?: string | null;
  source_urls: string[];
  pages: { url?: string }[];
  apply_unit: string;
}

const flex = (v: string | null | undefined): { year: number; month: number; day: number; hour: number | null; minute: number | null } | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(v ?? "");
  return m ? { year: +m[1], month: +m[2], day: +m[3], hour: m[4] ? +m[4] : null, minute: m[5] ? +m[5] : null } : null;
};
const unitOf: Record<string, "store_select" | "store_independent" | "per_product" | "single" | "unknown"> = { one_form_one: "single", store_select: "store_select", per_store: "store_independent", per_product: "per_product", unknown: "unknown" };

/** 登録案の項目 → 既存の登録フォームの下書き（AIの読み取り結果と同じ形に写し、既存の正規化・マスター照合を通す。値はAIの出力のまま） */
export function draftFromProposal(p: Pick<ProposalRowForConfirm, "fields" | "source_urls" | "apply_unit">, data: AppData, now: Date, sourceUrl?: string): LotteryDraft {
  const f = p.fields;
  const v = (k: string): string => String(f[k]?.value ?? "").trim();
  const receive = v("receive_method");
  const raw = {
    is_lottery_announcement: true,
    chain_name: v("store"),
    store_name: v("store"),
    products: v("product") ? [{ name: v("product"), code: "", quantity: 1, unit: null }] : [],
    apply_start: flex(v("apply_start")),
    apply_deadline: flex(v("deadline")),
    result_date: flex(v("result_at")),
    procedure_start: flex(v("purchase_start")),
    procedure_deadline: flex(v("purchase_end")),
    receive_start: flex(v("receive_start")),
    receive_deadline: flex(v("receive_end")),
    apply_unit: unitOf[p.apply_unit] ?? "unknown",
    apply_url: /^https?:\/\//.test(v("apply_url")) ? v("apply_url") : "",
    receive_method: receive === "store" || receive === "shipping" || receive === "either" ? receive : "unknown",
    limit_max_count: /^\d+$/.test(v("per_person_limit")) ? Math.min(99, Math.max(1, Number(v("per_person_limit")))) : null,
    conditions_text: v("conditions").slice(0, 2000),
    announcement_method: v("result_method").slice(0, 200),
    notes: "新AIの登録案から作成（人が確認して確定）",
  };
  const ex = normalizeExtraction(raw, now);
  return buildDraft(ex, data, { sourceUrl: sourceUrl ?? p.source_urls[0] });
}

export type ConfirmCheck = {
  ok: boolean;
  /** 確定できない理由（人に見せる日本語） */
  blockers: string[];
  /** 新規に登録するときに人の確認が要る理由（AIが既存と同じと判断した・照合の後に似た抽選が増えた） */
  needsAck: string[];
  identity: { relation: IdentityRelation | null; label: string; targetId: string | null; verified: boolean; pending: string | null };
  /** 照合の後に作られた、似た抽選（ID・作成時刻） */
  newSince: { id: string; createdAt: string }[];
};

/** 確定の直前の客観的な検査（AIは呼ばない） */
export async function checkConfirmable(db: Db, householdId: string, proposalId: string, expectVersion: number, now = new Date()): Promise<{ row: ProposalRowForConfirm | null; check: ConfirmCheck }> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const blockers: string[] = [];
  const needsAck: string[] = [];
  const r = (await t("registration_proposals").select("id,candidate_id,proposal_key,version,decision,verified,superseded_at,fields,source_urls,pages,apply_unit,judged_at").eq("household_id", householdId).eq("id", proposalId).maybeSingle()) as { data: ProposalRowForConfirm | null; error: unknown };
  const empty: ConfirmCheck = { ok: false, blockers: ["登録案が見つかりません"], needsAck: [], identity: { relation: null, label: "", targetId: null, verified: false, pending: null }, newSince: [] };
  if (r.error || !r.data) return { row: null, check: empty };
  const row = r.data;
  if (row.superseded_at || row.version !== expectVersion) blockers.push("登録案が再評価で新しい版になりました。画面を更新してから確定してください");
  const c = (await t("collection_candidates").select("status,lottery_id,source_url").eq("household_id", householdId).eq("id", row.candidate_id).maybeSingle()) as { data: { status: string; lottery_id: string | null; source_url: string | null } | null };
  if (!c.data) blockers.push("候補が見つかりません");
  else if (c.data.status === "auto_registered" || c.data.lottery_id) blockers.push("この候補はすでに登録・結び付け済みです（二重に登録しません）");
  const id = row.fields._identity?.identity;
  const identity = { relation: id?.relation ?? null, label: id ? (id.pending ? "未照合" : IDENTITY_LABELS[id.relation]) : "未照合（照合の結果なし）", targetId: id?.targetId ?? null, verified: !!id?.verified, pending: id?.pending ?? (id ? null : "none") };
  if (identity.pending) blockers.push("既存の登録との照合が終わっていません（未照合）。照合が終わるまで確定しません（保留・除外はできます）");
  else if ((identity.relation === "same" || identity.relation === "update") && identity.verified) needsAck.push(`AIは「${identity.label}」と判断しています（照合先: ${identity.targetId?.startsWith("p:") ? "別の候補の登録案" : "登録済みの抽選"}）。新規に登録するなら、別の機会であることを確認してください`);
  // 照合の後に作られた似た抽選（候補の検索だけ）。照合の時刻が無い古い行は、登録案の作成以降を対象にする
  const since = id?.at ?? row.judged_at ?? null; // 照合の時刻＝この版の判断の時刻
  let newSince: { id: string; createdAt: string }[] = [];
  const load = await loadExistingOpportunities(db, householdId, { basisAt: now.toISOString(), candidateId: row.candidate_id, mode: "real" });
  if (!load.ok) blockers.push("登録済みの抽選を読み取れませんでした。少し後にもう一度お試しください");
  else {
    const known = new Set((id?.candidates ?? []).map((x) => x.id));
    const cands = retrieveIdentityCandidates(opportunityFromRecord({ proposalKey: row.proposal_key, decision: row.decision, sourceUrls: row.source_urls ?? [], fields: row.fields as never, pages: row.pages ?? [] }, c.data?.source_url ? [c.data.source_url] : []), load.items.filter((e) => e.kind === "lottery"));
    newSince = cands.filter((x) => !known.has(x.target.id) && (!since || x.target.createdAt > since)).map((x) => ({ id: x.target.id, createdAt: x.target.createdAt })).slice(0, 5);
    if (newSince.length) needsAck.push(`照合の後に、似た抽選が ${newSince.length} 件登録されています。同じ抽選でないか確認してください`);
  }
  return { row, check: { ok: blockers.length === 0, blockers, needsAck, identity, newSince } };
}

/** 人の確定の記録（登録案のレビューの履歴に追記。修正なしの承認として、確定の内容を note に残す） */
export async function recordConfirmation(db: Db, householdId: string, row: Pick<ProposalRowForConfirm, "id" | "proposal_key">, kind: "created" | "linked", lotteryId: string): Promise<boolean> {
  const r = (await (db as unknown as Loose).from("registration_proposal_reviews").insert({ household_id: householdId, proposal_key: row.proposal_key, proposal_id: row.id, decision: "approve_with_edits", edits: {}, note: `${kind === "created" ? "人が確定して新規に登録" : "人が確定して既存に結び付け"}: ${lotteryId}` })) as { error: unknown };
  return !r.error;
}

/**
 * 既存に結び付け（人の操作）。結び付けてよい相手は、AIの照合先（登録済みの抽選）か、照合の後に増えた似た抽選だけ（人が画面で見た相手）。
 * 候補は条件つきの更新で確保する（同時に2回押されても1回だけ）。抽選には情報源URLを足すだけ（確定情報は変えない）
 */
export async function linkProposalToLottery(db: Db, householdId: string, a: { proposalId: string; version: number; lotteryId: string; ack?: boolean; appendSource: (db: Db, lotteryId: string, url: string) => Promise<boolean> }): Promise<{ ok: true } | { ok: false; error: string; check?: ConfirmCheck }> {
  const { row, check } = await checkConfirmable(db, householdId, a.proposalId, a.version);
  if (!row || !check.ok) return { ok: false, error: check.blockers[0] ?? "確定できません", check };
  const allowed = new Set([...(check.identity.targetId && !check.identity.targetId.startsWith("p:") ? [check.identity.targetId] : []), ...check.newSince.map((x) => x.id)]);
  if (!allowed.has(a.lotteryId)) return { ok: false, error: "結び付ける抽選は、照合先として表示されたものから選んでください", check };
  if (check.identity.targetId === a.lotteryId && !check.identity.verified && !a.ack) return { ok: false, error: "照合の根拠が未確認です。内容を確認してから結び付けてください", check };
  if (check.identity.targetId !== a.lotteryId && !a.ack) return { ok: false, error: "照合の後に登録された抽選です。同じ抽選であることを確認してください", check };
  const t = (n: string) => (db as unknown as Loose).from(n);
  const cand = (await t("collection_candidates").select("source_url").eq("id", row.candidate_id).maybeSingle()) as { data: { source_url: string | null } | null };
  const now = new Date().toISOString();
  const claim = (await t("collection_candidates").update({ status: "duplicate", lottery_id: a.lotteryId, job_state: "completed", reasons: ["人が登録案を確認し、既存の抽選に結び付けました"], resolved_at: now, manual_state: "resolved", manual_resolved_at: now }).eq("household_id", householdId).eq("id", row.candidate_id).is("lottery_id", null).neq("status", "auto_registered").select("id")) as { data: { id: string }[] | null; error: unknown };
  if (claim.error || !claim.data?.length) return { ok: false, error: "この候補はすでに処理されています（二重に結び付けません）" };
  if (cand.data?.source_url) await a.appendSource(db, a.lotteryId, cand.data.source_url);
  await recordConfirmation(db, householdId, row, "linked", a.lotteryId);
  return { ok: true };
}
