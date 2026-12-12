/** 利用者向けの一覧に出す候補。AIの作業キュー・管理用の評価画面には適用しない。 */
export type CandidateOpportunityState = "open" | "registered" | "excluded" | "working";
export function hasManualReview(row: { triage?: string | null; manual_state?: string | null }): boolean {
  return row.triage === "manual" && row.manual_state === "open";
}
export function isUserReviewCandidate(row: {
  kind?: string | null;
  lottery_id?: string | null;
  triage?: string | null;
  manual_state?: string | null;
  draft?: unknown;
}, states: CandidateOpportunityState[]): boolean {
  if (states.includes("open")) return true;
  if (row.lottery_id || row.kind === "update") return false;
  if (hasManualReview(row)) return true;
  // 新方式が機会を識別した場合は、単に調査中・登録済み・除外済みのものを旧下書きで復活させない。
  return states.length === 0 && !!(row.draft as { input?: unknown } | null)?.input;
}
export function opportunityState(
  draft: unknown,
  p: { id: string; proposal_key: string; decision: string; human_review?: string | null },
): CandidateOpportunityState {
  const current = (draft as { autoApply?: Record<string, { proposalId: string; action: string }> } | null)?.autoApply?.[p.proposal_key];
  const action = current?.proposalId === p.id ? current.action : null;
  return action === "created" || action === "linked" || action === "updated" ? "registered"
    : action === "excluded" ? "excluded" : p.decision === "none" && !p.human_review?.trim() ? "working" : "open";
}
