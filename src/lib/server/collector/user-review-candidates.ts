import "server-only";
import { hasManualReview, isUserReviewCandidate, opportunityState } from "@/lib/collector/candidate-visibility";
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

/**
 * バッジ用の軽量な列。draft 全文（数KB〜）は読まず、判定に使う部分だけをJSONの経路で取り出す（E3）。
 *  - 受付終了の判定: input.applyPeriods / input.applyDeadline と due_at
 *  - 登録案の進み具合: autoApply
 *  - 「旧下書きに input があるか」は本文を読まず、ページごとの id 問い合わせ（draft->>input が NULL でないもの）で判定する
 */
export const BADGE_COLS = "id,status,due_at,kind,lottery_id,triage,manual_state,periods:draft->input->applyPeriods,deadline:draft->input->applyDeadline,auto_apply:draft->autoApply";
type BadgeRow = { id: string; status: string; due_at: string | null; kind: string | null; lottery_id: string | null; triage: string | null; manual_state: string | null; periods: unknown; deadline: unknown; auto_apply: unknown };
/** 判定に必要な部分だけを持つ疑似の draft（実際の draft と同じ経路で isApplicationClosed / opportunityState が読む） */
const slimDraft = (r: BadgeRow) => ({ input: { applyPeriods: r.periods ?? undefined, applyDeadline: r.deadline ?? undefined }, autoApply: r.auto_apply ?? undefined });

/** 件数だけが必要なバッジ用。`loadUserReviewCandidates(...).length` と同じ件数を、draft 全文を読まずに返す。DBを書き換えない。 */
export async function countUserReviewCandidates(db: Db, now: Date, preview: boolean): Promise<number> {
  const pageSize = 100;
  const visibleLimit = 500;
  let count = 0;
  for (let offset = 0; count < visibleLimit; offset += pageSize) {
    const { data, error } = await db.from("collection_candidates").select(BADGE_COLS).eq("job_state", "review").in("status", ["pending", "failed"]).or(NOT_INTERNAL_TEASER).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + pageSize - 1) as unknown as { data: BadgeRow[] | null; error: unknown };
    if (error) throw error;
    if (!data?.length) break;
    // 締切判定は、実際の draft が input を持つ場合と同じ形で行う（input が無い行は applyPeriods 等も無いので結果は同じ）
    const rows = data.filter((row) => row.status !== "pending" || !isApplicationClosed({ dueAt: row.due_at, draft: slimDraft(row) }, now));
    type Progress = { id: string; candidate_id: string; proposal_key: string; decision: string; human_review: string | null };
    const byCandidate = new Map<string, Progress[]>();
    if (preview && rows.length) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ps = await (db as any).from("registration_proposals").select("id,candidate_id,proposal_key,decision,human_review:fields->_ask_human->>value").in("candidate_id", rows.map((row) => row.id)).is("superseded_at", null) as { data: Progress[] | null; error: unknown };
      if (ps.error) throw ps.error;
      for (const p of ps.data ?? []) {
        const current = byCandidate.get(p.candidate_id) ?? [];
        current.push(p);
        byCandidate.set(p.candidate_id, current);
      }
    }
    // 旧下書きの input の有無が結果を左右するのは「登録案が無く・更新でなく・人の確認でもない」行だけ。その行についてだけ id で確認する
    const needsInput = rows.filter((row) => !(byCandidate.get(row.id)?.length) && !row.lottery_id && row.kind !== "update" && !hasManualReview(row)).map((r) => r.id);
    let withInput = new Set<string>();
    if (needsInput.length) {
      const res = await db.from("collection_candidates").select("id").in("id", needsInput).not("draft->>input", "is", null);
      if (res.error) throw res.error;
      withInput = new Set((res.data ?? []).map((r) => r.id as string));
    }
    for (const row of rows) {
      const states = (byCandidate.get(row.id) ?? []).map((p) => opportunityState(slimDraft(row), p));
      if (isUserReviewCandidate({ ...row, draft: withInput.has(row.id) ? { input: {} } : null }, states)) count++;
    }
    if (data.length < pageSize) break;
  }
  return Math.min(count, visibleLimit);
}
