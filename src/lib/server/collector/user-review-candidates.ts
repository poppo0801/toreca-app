import "server-only";
import { isUserReviewCandidate, opportunityState } from "@/lib/collector/candidate-visibility";
import { isApplicationClosed } from "@/lib/collector/closed";
import { NOT_INTERNAL_TEASER } from "@/lib/collector/teaser-filter";
import type { Db } from "@/lib/server/lottery-service";

export const REVIEW_COLS = "id,source_id,title,source_url,status,reasons,draft,lottery_id,fetched_at,job_state,kind,attempts,next_run_at,last_error,due_at,last_changed_at,memo_id,triage,manual_state,manual_reason";
export const reviewCandidatesQuery = (db: Db) => db.from("collection_candidates").select(REVIEW_COLS).eq("job_state", "review").in("status", ["pending", "failed"]).or(NOT_INTERNAL_TEASER).order("created_at", { ascending: false }).order("id", { ascending: false });

/** 一覧とバッジの共通の選定。判定待ちの行を先に除き、表示上限（500件）を押し出さない。DBを書き換えない。 */
export async function loadUserReviewCandidates(db: Db, now: Date, preview: boolean) {
  const pageSize = 100;
  const visibleLimit = 500;
  const out: NonNullable<Awaited<ReturnType<typeof reviewCandidatesQuery>>["data"]> = [];
  for (let offset = 0; out.length < visibleLimit; offset += pageSize) {
    const { data, error } = await reviewCandidatesQuery(db).range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;
    const rows = data.filter((row) => row.status !== "pending" || !isApplicationClosed({ dueAt: row.due_at, draft: row.draft }, now));
    type Progress = { id: string; candidate_id: string; proposal_key: string; decision: string; human_review: string | null };
    const byCandidate = new Map<string, Progress[]>();
    if (preview && rows.length) {
      // 登録案はまだ生成済み型に含まれていない。
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ps = await (db as any).from("registration_proposals").select("id,candidate_id,proposal_key,decision,human_review:fields->_ask_human->>value").in("candidate_id", rows.map((row) => row.id)).is("superseded_at", null) as { data: Progress[] | null; error: unknown };
      if (ps.error) throw ps.error;
      for (const p of ps.data ?? []) {
        const current = byCandidate.get(p.candidate_id) ?? [];
        current.push(p);
        byCandidate.set(p.candidate_id, current);
      }
    }
    for (const row of rows) {
      const states = (byCandidate.get(row.id) ?? []).map((p) => opportunityState(row.draft, p));
      if (isUserReviewCandidate(row, states)) out.push(row);
    }
    if (data.length < pageSize) break;
  }
  return out.slice(0, visibleLimit);
}
