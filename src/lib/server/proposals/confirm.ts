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
import { buildDraft, findDuplicates, type LotteryDraft } from "@/lib/lottery-match";
import type { LotteryInput } from "@/lib/lottery-input";
import type { AppData } from "@/types/domain";
import type { Db } from "@/lib/server/lottery-service";
import { retrieveIdentityCandidates, opportunityFromRecord, IDENTITY_LABELS, type IdentityRelation } from "@/lib/judgment/xsource/opportunity-identity";
import { proposalSurfaceEnabled } from "./flag";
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
/** 候補の画面から、新方式の解析結果で確認・登録できるか（登録案を画面で読める環境。停止: PROPOSAL_KILL） */
export function candidateConfirmEnabled(env: Env = process.env): boolean {
  return proposalConfirmEnabled(env) || proposalSurfaceEnabled(env);
}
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

// 空白（全角を含む）を除いて比べる。以前は正規表現の「\s」が「s」になっており、英字の s を消していた（NEW_AI_LAUNCH で是正）
const nz = (x: string): string => x.normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
/** 店舗の値を、登録済みの系列の名称・別名（最も長く一致するもの）で、系列と店舗に分ける */
export function splitChainStore(text: string, data: Pick<AppData, "chains">): { chain: string; store: string } {
  const t = nz(text);
  let best: { name: string; len: number } | null = null;
  for (const c of data.chains) {
    for (const n of [c.name, ...(((c as { aliases?: string[] }).aliases) ?? [])]) {
      const k = nz(n ?? "");
      if (k.length >= 2 && t.startsWith(k) && (!best || k.length > best.len)) best = { name: c.name, len: k.length };
    }
  }
  if (!best) return { chain: text.trim(), store: "" };
  // 元の文字列から、系列の名前の長さ分（正規化後）を取り除いた残りを店舗名にする
  let i = 0, seen = 0;
  while (i < text.length && seen < best.len) { if (!/[\s　]/.test(text[i])) seen += nz(text[i]).length || 1; i++; }
  return { chain: best.name, store: text.slice(i).replace(/^[\s　・／/()（）【】-]+/, "").trim() };
}

/** 登録案の商品の値を商品ごとに分ける（区切りは「／」「/」だけ。分けた片方が短すぎるときは1つの名前のまま） */
export function productNames(value: string): string[] {
  const t = value.trim();
  if (!t) return [];
  const parts = t.split(/\s*[／/]\s*/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 && parts.every((x) => x.length >= 3) ? parts.slice(0, 8) : [t];
}

/** 登録案の項目 → 既存の登録フォームの下書き（AIの読み取り結果と同じ形に写し、既存の正規化・マスター照合を通す。値はAIの出力のまま） */
export function draftFromProposal(p: Pick<ProposalRowForConfirm, "fields" | "source_urls" | "apply_unit">, data: AppData, now: Date, sourceUrl?: string, override?: { chain: string; store: string; products: { name: string; quantity: number; unit: string | null }[] }): LotteryDraft {
  const f = p.fields;
  const v = (k: string): string => String(f[k]?.value ?? "").trim();
  const receive = v("receive_method");
  // 店舗の値（系列名＋店舗名のことが多い）を、登録済みの系列（名称・別名）で分ける。分けられなければ系列名として渡し、店舗は空（既存のマスター照合・人の選択に任せる。仮のマスターを増やさない）
  const split = override ? { chain: override.chain, store: override.store } : splitChainStore(v("store"), data);
  const raw = {
    is_lottery_announcement: true,
    chain_name: split.chain,
    store_name: split.store,
    // 1つの機会に複数の商品（「A／B」）: 商品ごとに分けて既存の商品マスターと照合する（1つの名前のまま写すと、存在しない商品として扱われ、仮の商品が増える）
    products: override ? override.products.map((p) => ({ name: p.name, code: "", quantity: p.quantity, unit: p.unit })) : productNames(v("product")).map((name) => ({ name, code: "", quantity: 1, unit: null })),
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
    notes: "",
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
  /** 候補の機会（登録・暫定の項目）の数。2以上なら項目ごとに確定する */
  items: number;
};

/** 確定の記録の印（レビューの note の先頭） */
const CONFIRM_NOTE = /^人が確定して(新規に登録|既存に結び付け): ([0-9a-f-]{36})/;
/** 候補の機会（現行の登録案のうち登録・暫定の項目）と、確定済みの項目（proposal_key → 抽選ID） */
export async function candidateItems(db: Db, householdId: string, candidateId: string): Promise<{ keys: string[]; confirmed: Map<string, string> }> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const ps = ((await t("registration_proposals").select("proposal_key").eq("household_id", householdId).eq("candidate_id", candidateId).is("superseded_at", null).in("decision", ["register", "tentative"])).data ?? []) as { proposal_key: string }[];
  const keys = [...new Set(ps.map((x) => x.proposal_key))];
  const confirmed = new Map<string, string>();
  if (keys.length) {
    const rv = ((await t("registration_proposal_reviews").select("proposal_key,note").eq("household_id", householdId).in("proposal_key", keys)).data ?? []) as { proposal_key: string; note: string | null }[];
    for (const x of rv) {
      const m = CONFIRM_NOTE.exec(x.note ?? "");
      if (m) confirmed.set(x.proposal_key, m[2]);
    }
    // 新方式の自動の確定（auto-apply.ts。候補の draft.autoApply に項目ごとに記録。人の確定の記録とは分ける）
    const cd = (await t("collection_candidates").select("draft").eq("household_id", householdId).eq("id", candidateId).maybeSingle()) as { data: { draft: { autoApply?: Record<string, { action?: string; lotteryId?: string }> } | null } | null };
    for (const [k, s] of Object.entries(cd.data?.draft?.autoApply ?? {})) if ((s.action === "created" || s.action === "linked" || s.action === "updated") && s.lotteryId && keys.includes(k) && !confirmed.has(k)) confirmed.set(k, s.lotteryId);
  }
  return { keys, confirmed };
}

/**
 * 確定の直前の客観的な検査（AIは呼ばない）。
 * LIVE_SNAPSHOT_REVIEW §4-①: 同じ投稿の複数の独立した機会は、項目ごとに確定できる（候補全体の登録済みの印で、他の項目を失わない）。
 * 確定済みかは、その項目（proposal_key）の確定の記録で判断する。1つの機会だけの候補は、従来どおり候補の状態でも判断する（旧方式が登録済みなら二重にしない）
 */
export async function checkConfirmable(db: Db, householdId: string, proposalId: string, expectVersion: number, now = new Date()): Promise<{ row: ProposalRowForConfirm | null; check: ConfirmCheck }> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const blockers: string[] = [];
  const needsAck: string[] = [];
  const r = (await t("registration_proposals").select("id,candidate_id,proposal_key,version,decision,verified,superseded_at,fields,source_urls,pages,apply_unit,judged_at").eq("household_id", householdId).eq("id", proposalId).maybeSingle()) as { data: ProposalRowForConfirm | null; error: unknown };
  const empty: ConfirmCheck = { ok: false, blockers: ["登録案が見つかりません"], needsAck: [], identity: { relation: null, label: "", targetId: null, verified: false, pending: null }, newSince: [], items: 0 };
  if (r.error || !r.data) return { row: null, check: empty };
  const row = r.data;
  if (row.superseded_at || row.version !== expectVersion) blockers.push("登録案が再評価で新しい版になりました。画面を更新してから確定してください");
  const c = (await t("collection_candidates").select("status,lottery_id,source_url").eq("household_id", householdId).eq("id", row.candidate_id).maybeSingle()) as { data: { status: string; lottery_id: string | null; source_url: string | null } | null };
  const items = await candidateItems(db, householdId, row.candidate_id);
  const multi = items.keys.length > 1;
  if (!c.data) blockers.push("候補が見つかりません");
  else if (items.confirmed.has(row.proposal_key)) blockers.push("この登録案はすでに確定済みです（二重に登録しません）");
  else if (!multi && (c.data.status === "auto_registered" || c.data.lottery_id)) blockers.push("この候補はすでに登録・結び付け済みです（二重に登録しません）");
  else if (multi && c.data.lottery_id && ![...items.confirmed.values()].includes(c.data.lottery_id)) needsAck.push("この候補は旧方式ですでに1件の抽選に登録されています。その抽選と同じ機会でないか確認してください");
  const id = row.fields._identity?.identity;
  const identity = { relation: id?.relation ?? null, label: id ? (id.pending ? "未照合" : IDENTITY_LABELS[id.relation]) : "未照合（照合の結果なし）", targetId: id?.targetId ?? null, verified: !!id?.verified, pending: id?.pending ?? (id ? null : "none") };
  if (identity.pending) needsAck.push("登録済みの抽選との照合がまだ終わっていません。同じ抽選が登録されていないか確認してください");
  else if ((identity.relation === "same" || identity.relation === "update") && identity.verified) needsAck.push(`AIは「${identity.label}」と判断しています（照合先: ${identity.targetId?.startsWith("p:") ? "別の候補の登録案" : "登録済みの抽選"}）。新規に登録するなら、別の機会であることを確認してください`);
  // 照合の後に作られた似た抽選（候補の検索だけ）。照合の時刻＝この版の判断の時刻
  const since = id?.at ?? row.judged_at ?? null;
  let newSince: { id: string; createdAt: string }[] = [];
  const load = await loadExistingOpportunities(db, householdId, { basisAt: now.toISOString(), candidateId: row.candidate_id, mode: "real" });
  if (!load.ok) blockers.push("登録済みの抽選を読み取れませんでした。少し後にもう一度お試しください");
  else {
    const known = new Set((id?.candidates ?? []).map((x) => x.id));
    const cands = retrieveIdentityCandidates(opportunityFromRecord({ proposalKey: row.proposal_key, decision: row.decision, sourceUrls: row.source_urls ?? [], fields: row.fields as never, pages: row.pages ?? [] }, c.data?.source_url ? [c.data.source_url] : []), load.items.filter((e) => e.kind === "lottery"));
    newSince = cands.filter((x) => !known.has(x.target.id) && (!since || x.target.createdAt > since)).map((x) => ({ id: x.target.id, createdAt: x.target.createdAt })).slice(0, 5);
    if (newSince.length) needsAck.push(`照合の後に、似た抽選が ${newSince.length} 件登録されています。同じ抽選でないか確認してください`);
  }
  return { row, check: { ok: blockers.length === 0, blockers, needsAck, identity, newSince, items: items.keys.length } };
}

/** 人の確定の記録（登録案のレビューの履歴に追記。修正なしの承認として、確定の内容を note に残す） */
export async function recordConfirmation(db: Db, householdId: string, row: Pick<ProposalRowForConfirm, "id" | "proposal_key">, kind: "created" | "linked", lotteryId: string): Promise<boolean> {
  const r = (await (db as unknown as Loose).from("registration_proposal_reviews").insert({ household_id: householdId, proposal_key: row.proposal_key, proposal_id: row.id, decision: "approve_with_edits", edits: {}, note: `${kind === "created" ? "人が確定して新規に登録" : "人が確定して既存に結び付け"}: ${lotteryId}` })) as { error: unknown };
  return !r.error;
}

/** 候補の確定の操作の排他（既存の貸し出しの列 lease_until・locked_by を短く使う）。取れなければ null（同時の操作・連打） */
export async function claimCandidate(db: Db, householdId: string, candidateId: string, who: string): Promise<(() => Promise<void>) | null> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const now = new Date();
  const until = new Date(now.getTime() + 120_000).toISOString();
  const r = (await t("collection_candidates").update({ lease_until: until, locked_by: `confirm:${who}`.slice(0, 60) }).eq("household_id", householdId).eq("id", candidateId).or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`).select("id")) as { data: { id: string }[] | null; error: unknown };
  if (r.error || !r.data?.length) return null;
  return async () => {
    await t("collection_candidates").update({ lease_until: null, locked_by: null }).eq("household_id", householdId).eq("id", candidateId).eq("locked_by", `confirm:${who}`.slice(0, 60));
  };
}

/** 全ての機会が確定したら、候補を処理済みにする（1つでも未確定なら候補は一覧に残す＝他の機会を隠さない） */
async function finalizeIfAllConfirmed(db: Db, householdId: string, candidateId: string, created: boolean): Promise<void> {
  const items = await candidateItems(db, householdId, candidateId);
  if (!items.keys.length || items.keys.some((k) => !items.confirmed.has(k))) return;
  const first = [...items.confirmed.values()][0];
  const now = new Date().toISOString();
  await (db as unknown as Loose).from("collection_candidates").update({ status: created ? "auto_registered" : "duplicate", job_state: "completed", reasons: [created ? "人が登録案を確認して登録しました" : "人が登録案を確認し、既存の抽選に結び付けました"], resolved_at: now, completed_at: now, manual_state: "resolved", manual_resolved_at: now }).eq("household_id", householdId).eq("id", candidateId);
  await (db as unknown as Loose).from("collection_candidates").update({ lottery_id: first }).eq("household_id", householdId).eq("id", candidateId).is("lottery_id", null);
}

/**
 * 既存に結び付け（人の操作）。結び付けてよい相手は、AIの照合先（登録済みの抽選）か、照合の後に増えた似た抽選だけ（人が画面で見た相手）。
 * 候補の排他を取り、取った後に検査をやり直す（同時に2回押されても1回だけ）。抽選には情報源URLを足すだけ（確定情報は変えない）
 */
export async function linkProposalToLottery(db: Db, householdId: string, a: { proposalId: string; version: number; lotteryId: string; ack?: boolean; actor?: string | null; appendSource: (db: Db, lotteryId: string, url: string) => Promise<boolean> }): Promise<{ ok: true } | { ok: false; error: string; check?: ConfirmCheck }> {
  const pre = await checkConfirmable(db, householdId, a.proposalId, a.version);
  if (!pre.row) return { ok: false, error: pre.check.blockers[0] ?? "確定できません", check: pre.check };
  const release = await claimCandidate(db, householdId, pre.row.candidate_id, a.actor ?? "user");
  if (!release) return { ok: false, error: "この候補は別の操作で処理中です。少し後にもう一度お試しください" };
  try {
    const { row, check } = await checkConfirmable(db, householdId, a.proposalId, a.version);
    if (!row || !check.ok) return { ok: false, error: check.blockers[0] ?? "確定できません", check };
    const allowed = new Set([...(check.identity.targetId && !check.identity.targetId.startsWith("p:") ? [check.identity.targetId] : []), ...check.newSince.map((x) => x.id)]);
    if (!allowed.has(a.lotteryId)) return { ok: false, error: "結び付ける抽選は、照合先として表示されたものから選んでください", check };
    if (check.identity.targetId === a.lotteryId && !check.identity.verified && !a.ack) return { ok: false, error: "照合の根拠が未確認です。内容を確認してから結び付けてください", check };
    if (check.identity.targetId !== a.lotteryId && !a.ack) return { ok: false, error: "照合の後に登録された抽選です。同じ抽選であることを確認してください", check };
    const cand = (await (db as unknown as Loose).from("collection_candidates").select("source_url").eq("id", row.candidate_id).maybeSingle()) as { data: { source_url: string | null } | null };
    if (cand.data?.source_url) await a.appendSource(db, a.lotteryId, cand.data.source_url); // 同じURLは足さない（再試行しても増えない）
    if (!(await recordConfirmation(db, householdId, row, "linked", a.lotteryId))) return { ok: false, error: "確定の記録に失敗しました（抽選には情報源URLだけが足されています。もう一度押すと記録します）" };
    await finalizeIfAllConfirmed(db, householdId, row.candidate_id, false);
    return { ok: true };
  } finally {
    await release();
  }
}

/**
 * 新規に登録（人の操作・LIVE_SNAPSHOT_REVIEW §4-②）。登録フォームで人が直した内容を、保存の直前にサーバー側で確かめてから保存する:
 * 候補の排他 → 版・候補・照合の検査 → 最新の抽選との重複の検出（既存の findDuplicates）→ 保存（既存の saveLottery）→ 確定の記録 → 全ての機会が確定したら候補を処理済み。
 * 保存の後の記録に失敗しても、次の確定の検査で「照合の後に増えた似た抽選」として必ず見えるので、二重に登録しない（結び付けに切り替えられる）
 */
export async function saveProposalLottery(db: Db, householdId: string, a: { proposalId: string; version: number; input: LotteryInput; ack?: boolean; actor: string | null; save: (db: Db, householdId: string, input: LotteryInput, actor: string | null) => Promise<{ ok: true; id: string } | { ok: false; error: string }>; loadData: (db: Db, householdId: string) => Promise<AppData> }): Promise<{ ok: true; id: string } | { ok: false; error: string; duplicates?: string[]; check?: ConfirmCheck }> {
  const pre = await checkConfirmable(db, householdId, a.proposalId, a.version);
  if (!pre.row) return { ok: false, error: pre.check.blockers[0] ?? "確定できません", check: pre.check };
  const release = await claimCandidate(db, householdId, pre.row.candidate_id, a.actor ?? "user");
  if (!release) return { ok: false, error: "この候補は別の操作で処理中です。少し後にもう一度お試しください" };
  try {
    const { row, check } = await checkConfirmable(db, householdId, a.proposalId, a.version);
    if (!row || !check.ok) return { ok: false, error: check.blockers[0] ?? "確定できません", check };
    if (check.needsAck.length && !a.ack) return { ok: false, error: check.needsAck[0], check };
    const data = await a.loadData(db, householdId);
    const dups = findDuplicates(a.input, data.lotteries, row.source_urls?.[0], data).filter((d) => d.level === "high");
    if (dups.length && !a.ack) return { ok: false, error: "保存の直前に、同じ抽選が登録されていることが分かりました。既存に結び付けるか、別の機会であることを確認してください", duplicates: dups.map((d) => d.lotteryId) };
    const saved = await a.save(db, householdId, a.input, a.actor);
    if (!saved.ok) return saved;
    await recordConfirmation(db, householdId, row, "created", saved.id);
    await finalizeIfAllConfirmed(db, householdId, row.candidate_id, true);
    return { ok: true, id: saved.id };
  } finally {
    await release();
  }
}
