import { describe, expect, it, vi } from "vitest";
import { loadUserReviewCandidates } from "@/lib/server/collector/user-review-candidates";
import type { Db } from "@/lib/server/lottery-service";

describe("抽選候補の一覧と件数の共通取得", () => {
  it("先頭100件が判定待ちでも、後にある確認可能な候補と人への確認依頼を残す", async () => {
    const first = Array.from({ length: 100 }, (_, i) => ({ id: `waiting-${i}`, status: "pending", draft: null }));
    const older = [
      { id: "legacy", status: "pending", draft: { input: {} } },
      { id: "mixed", status: "pending", draft: null },
      { id: "ask-human", status: "pending", draft: null },
      { id: "expired", status: "pending", draft: { input: {} }, due_at: "2026-12-11T12:00:00Z" },
    ];
    const range = vi.fn(async (start: number) => ({ data: start === 0 ? first : older, error: null }));
    const rows = [
      { candidate_id: "mixed", id: "p1", proposal_key: "waiting", decision: "none", human_review: null },
      { candidate_id: "mixed", id: "p2", proposal_key: "review", decision: "tentative", human_review: null },
      { candidate_id: "ask-human", id: "p3", proposal_key: "human", decision: "none", human_review: "対象店舗をアプリで確認" },
    ];
    const from = vi.fn((table: string) => {
      const q = { select: () => q, eq: () => q, in: (_: string, ids: string[]) => table === "collection_candidates" ? q : { is: async () => ({ data: rows.filter((p) => ids.includes(p.candidate_id)), error: null }) }, or: () => q, order: () => q, range };
      return q;
    });
    const actual = await loadUserReviewCandidates({ from } as unknown as Db, new Date("2026-12-12T10:00:00Z"), true);
    expect(actual.map((c) => c.id)).toEqual(["legacy", "mixed", "ask-human"]);
    expect(range.mock.calls).toEqual([[0, 99], [100, 199]]);
  });
});
