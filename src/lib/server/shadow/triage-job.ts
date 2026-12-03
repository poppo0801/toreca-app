/**
 * 新方式の一次判定のジョブ側（2026-12 新方式の単独運用・費用効率）。保存済みの原文から一次判定（triage.ts）の入力を作り、AIの判断を検証して保存し、
 * 対象外（引用が原文に実在するもの）なら詳しい調査をせずに候補を除外する。
 *  - 書き込み先: 候補（collection_candidates）の draft.triage・状態（除外のときだけ）・due_at（空のときだけ）と、実行台帳（shadow_judgments。費用の記録）。抽選・応募・履歴には書かない。
 *  - 自動の確定が止まっている（判断の主体が旧方式・自動登録 OFF・NEW_AI_AUTO=off）ときは、除外せず理由つきで候補に残す。
 *  - 費用は実行台帳に必ず記録する（予算の根拠）。記録できなければ失敗として返し、呼び出し側が実行を止める。
 */
import { evidenceFromLastGood } from "@/lib/collector/evidence";
import type { Db } from "@/lib/server/lottery-service";
import { loadProductMasterNote, loadUserRegion, postFromCandidate, regionFitNote, withFullPostText, type CandidateRow } from "@/lib/server/proposals/generate";
import { loadExistingOpportunities } from "@/lib/server/proposals/identity-store";
import { newAiAutoAllowed } from "@/lib/server/proposals/auto-apply";
import { planXPost } from "@/lib/judgment/xsource/x-origin";
import { allItemsOut, runTriage, TRIAGE_PROMPT_VERSION, type TriageAi, type TriageDecision, type TriageEffort, type TriageInput } from "@/lib/judgment/xsource/triage";

type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Env = Record<string, string | undefined>;

/** 候補に保存する一次判定（原文・引用以外の値。引用は原文の一部＝公開告知の文言で、理由の確認に使う） */
export interface StoredTriage extends Omit<TriageDecision, "costJpy"> {
  v: 1;
  /** この判定に使った証拠のハッシュ（shadow_jobs.evidence_hash）。証拠が変われば判定し直す */
  hash: string;
  at: string;
  model: string;
  costJpy: number | null;
  issues: string[];
  /** 調査の結果、より深い調査へ上げた回数と元の深さ（調査が足りなかったとき） */
  escalations?: number;
  escalatedFrom?: TriageEffort;
  /** AIの失敗・出力なし（このときは通常の深さで調べる。除外しない） */
  failed?: boolean;
}

export const readStoredTriage = (draft: unknown, hash: string | null | undefined): StoredTriage | null => {
  const t = (draft as { triage?: StoredTriage } | null)?.triage;
  return t && t.v === 1 && (!hash || t.hash === hash) ? t : null;
};

const dayOf = (s: string | null): string | null => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/** 一次判定の入力（保存済みの原文だけ。外部へは取りに行かない）。原文が無ければ null */
export async function buildTriageInput(db: Db, householdId: string, candidate: CandidateRow): Promise<{ input: TriageInput; itemCount: number } | null> {
  const raw = postFromCandidate(candidate);
  if (!raw) return null;
  const post = await withFullPostText(db, householdId, candidate, raw);
  const stored = evidenceFromLastGood(candidate.last_good);
  const plan = planXPost(post);
  const basisAt = stored?.fetchedAt ?? new Date().toISOString();
  const [region, products, existing] = await Promise.all([loadUserRegion(db, householdId), loadProductMasterNote(db, householdId), loadExistingOpportunities(db, householdId, { basisAt, candidateId: candidate.id, mode: "real" }).catch(() => ({ ok: false, items: [] }))]);
  const today = basisAt.slice(0, 10);
  // 登録済みの抽選のうち、受付中・近日（締切が基準日以降・不明）のもの。重複の見込みの参考（照合そのものは調査の後の段）
  const lines = (existing.items ?? [])
    .filter((e) => e.kind === "lottery" && !e.archived && (!dayOf(e.applyDeadline) || dayOf(e.applyDeadline)! >= today))
    .sort((a, b) => (dayOf(a.applyDeadline) ?? "9").localeCompare(dayOf(b.applyDeadline) ?? "9"))
    .slice(0, 60)
    .map((e) => `- ${[e.chain, e.store].filter(Boolean).join(" ") || "（店舗不明）"}／${e.products.slice(0, 3).join("・") || "商品不明"}／受付 ${dayOf(e.applyStart) ?? "?"}〜${dayOf(e.applyDeadline) ?? "?"}`.slice(0, 160));
  const input: TriageInput = {
    text: post.text,
    notes: post.notes ?? [],
    linked: (stored?.linkedPages ?? []).slice(0, 3).map((l) => ({ host: (() => { try { return new URL(l.url).host; } catch { return "?"; } })(), text: l.text })),
    items: plan.isList ? plan.items.map((x) => ({ no: x.itemNo, label: x.groupLabel, text: x.itemText })) : [],
    basisAt,
    context: [regionFitNote(region), products].filter((x): x is string => !!x).map((x) => x.slice(0, 600)),
    existing: lines,
  };
  return { input, itemCount: plan.isList ? plan.items.length : 0 };
}

export type TriageOutcome = { outcome: "excluded" | "kept" | "held" | "failed" | "budget" | "no_evidence" | "record_failed" | "not_pending"; costJpy: number; triage: StoredTriage | null };

/**
 * 一次判定を行い、保存する。対象外（候補全体、またはまとめ投稿の全項目）で自動の確定が許可されていれば、候補を除外する（理由・引用つき）。
 * remainingJpy: この判定に使える残額（日次・月次・通算の残りから呼び出し側が算出）。最悪費用が残額を超えるなら呼ばない。
 */
export async function triageCandidate(a: { db: Db; householdId: string; candidate: CandidateRow; evidenceHash: string; ai: TriageAi; remainingJpy: number; env?: Env; now?: () => Date }): Promise<TriageOutcome> {
  const t = (n: string) => (a.db as unknown as Loose).from(n);
  const now = a.now ?? (() => new Date());
  const cur = (await t("collection_candidates").select("status").eq("household_id", a.householdId).eq("id", a.candidate.id).maybeSingle()) as { data: { status: string } | null };
  if (!cur.data || cur.data.status !== "pending") return { outcome: "not_pending", costJpy: 0, triage: null };
  const built = await buildTriageInput(a.db, a.householdId, a.candidate);
  if (!built) return { outcome: "no_evidence", costJpy: 0, triage: null };
  if (a.ai.worstCostJpy(built.input) > a.remainingJpy) return { outcome: "budget", costJpy: 0, triage: null };
  const t0 = Date.now();
  const r = await runTriage(a.ai, built.input);
  const cost = Math.round(Number(r.costJpy ?? 0) * 10_000) / 10_000;
  const failed = "failed" in r;
  const at = now().toISOString();
  const stored: StoredTriage = failed
    ? { v: 1, hash: a.evidenceHash, at, model: a.ai.model, costJpy: r.costJpy, issues: ["ai_failed"], failed: true, scope: "unsure", reason: "", quote: "", effort: "standard", effortWhy: "一次判定のAIが失敗したため通常の深さで調べる", deadline: null, likelyDuplicate: false, items: [] }
    : { v: 1, hash: a.evidenceHash, at, model: a.ai.model, costJpy: r.costJpy, issues: r.issues, scope: r.scope, reason: r.reason, quote: r.quote, effort: r.effort, effortWhy: r.effortWhy, deadline: r.deadline, likelyDuplicate: r.likelyDuplicate, items: r.items };
  // 費用の記録（予算の根拠）。AIを呼んだら費用0でも記録する（呼び出し回数の追跡）。原文は記録しない
  const outItems = stored.items.filter((x) => x.scope === "out_of_scope").length;
  const row = { household_id: a.householdId, job_id: null, candidate_id: a.candidate.id, prompt_version: TRIAGE_PROMPT_VERSION, model_id: a.ai.model.slice(0, 80), status: failed ? "error" : "accepted", attempts: 1, cost_jpy: r.costJpy === null ? null : cost, latency_ms: Date.now() - t0, structure_new: "triage", structure_legacy: null, opportunity_count: null, record: { v: 1, kind: "triage", at, scope: stored.scope, effort: stored.effort, items: built.itemCount, outItems, likelyDuplicate: stored.likelyDuplicate, hasDeadline: !!stored.deadline, issues: stored.issues.slice(0, 8), costJpy: r.costJpy } };
  let ins = (await t("shadow_judgments").insert(row)) as { error: unknown };
  for (let k = 0; k < 2 && ins.error; k++) ins = (await t("shadow_judgments").insert(row)) as { error: unknown };
  if (ins.error) return { outcome: "record_failed", costJpy: cost, triage: null };

  // 候補へ保存（最新の draft に足す。他の記録を消さない）
  const fresh = (await t("collection_candidates").select("status,draft,due_at").eq("household_id", a.householdId).eq("id", a.candidate.id).maybeSingle()) as { data: { status: string; draft: Record<string, unknown> | null; due_at: string | null } | null };
  if (!fresh.data || fresh.data.status !== "pending") return { outcome: "not_pending", costJpy: cost, triage: stored };
  const draft = { ...(fresh.data.draft ?? {}), triage: stored };
  const due = !fresh.data.due_at && stored.deadline ? { due_at: `${stored.deadline}T23:59:00+09:00` } : {};
  const out = !failed && (stored.scope === "out_of_scope" || allItemsOut(stored, built.itemCount));
  if (!out) {
    await t("collection_candidates").update({ draft, ...due }).eq("household_id", a.householdId).eq("id", a.candidate.id).eq("status", "pending");
    return { outcome: failed ? "failed" : "kept", costJpy: cost, triage: stored };
  }
  const why = (stored.scope === "out_of_scope" ? stored.reason : stored.items.map((x) => x.reason).filter(Boolean).slice(0, 2).join("／")) || "対象外";
  const gate = await newAiAutoAllowed(a.db, a.householdId, a.env ?? process.env);
  if (!gate.ok && gate.reason.startsWith("engine_")) {
    // 判断の主体が旧方式（切り戻し中）: 候補の状態・理由は旧方式のもの。一次判定は保存だけ（比較用）
    await t("collection_candidates").update({ draft, ...due }).eq("household_id", a.householdId).eq("id", a.candidate.id).eq("status", "pending");
    return { outcome: "kept", costJpy: cost, triage: stored };
  }
  if (!gate.ok) {
    await t("collection_candidates").update({ draft, ...due, job_state: "review", reasons: [`新方式（AI）の一次判定: 対象外の見込み（${why}）。自動の確定が止まっているため候補に残しています`.slice(0, 300)] }).eq("household_id", a.householdId).eq("id", a.candidate.id).eq("status", "pending");
    return { outcome: "held", costJpy: cost, triage: stored };
  }
  await t("collection_candidates")
    .update({ draft, ...due, status: "excluded", job_state: "skipped", reasons: [`新方式（AI）の一次判定で除外: ${why}`.slice(0, 300)], resolved_at: at, completed_at: at, lease_until: null, locked_by: null })
    .eq("household_id", a.householdId)
    .eq("id", a.candidate.id)
    .eq("status", "pending");
  return { outcome: "excluded", costJpy: cost, triage: stored };
}

/** 調査の後、深さを1段上げて調べ直すべき項目（AIの判断が確定に至らなかったもの）。quick は確定しなかった項目すべて、standard は資源の上限で打ち切られた・進まなかった項目だけ */
export function itemsToEscalate(effort: TriageEffort, records: readonly { itemNo: number; decision: string; verified: boolean; endReason: string }[]): number[] {
  if (effort === "deep") return [];
  const settled = (r: { decision: string; verified: boolean }) => r.verified && (r.decision === "register" || r.decision === "exclude");
  const cutOff = new Set(["limit_turns", "limit_fetches", "limit_cost", "limit_calls", "limit_time", "no_progress", "agent_failed", "unreachable"]);
  return records.filter((r) => !settled(r) && (effort === "quick" || r.decision === "none" || !r.verified || cutOff.has(r.endReason))).map((r) => r.itemNo);
}

export const nextEffort = (e: TriageEffort): TriageEffort => (e === "quick" ? "standard" : "deep");

/** 深さを上げたことを候補の一次判定に保存する（同じ証拠のときだけ） */
export async function saveEscalation(db: Db, householdId: string, candidateId: string, tr: StoredTriage): Promise<StoredTriage | null> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const fresh = (await t("collection_candidates").select("draft").eq("household_id", householdId).eq("id", candidateId).maybeSingle()) as { data: { draft: Record<string, unknown> | null } | null };
  const cur = readStoredTriage(fresh.data?.draft, tr.hash);
  if (!cur) return null;
  const next: StoredTriage = { ...cur, effort: nextEffort(cur.effort), escalatedFrom: cur.effort, escalations: (cur.escalations ?? 0) + 1 };
  const r = (await t("collection_candidates").update({ draft: { ...(fresh.data?.draft ?? {}), triage: next } }).eq("household_id", householdId).eq("id", candidateId)) as { error: unknown };
  return r.error ? null : next;
}
