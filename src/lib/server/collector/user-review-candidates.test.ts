import { describe, expect, it, vi } from "vitest";
import { BADGE_COLS, countUserReviewCandidates, loadUserReviewCandidates } from "@/lib/server/collector/user-review-candidates";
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

  it("バッジの件数は、draft全文を読まなくても一覧（loadUserReviewCandidates）の件数と一致する", async () => {
    const big = { input: { title: "x".repeat(5000) } };
    const full = [
      ...Array.from({ length: 120 }, (_, i) => ({ id: `w${i}`, status: "pending", draft: null })),
      { id: "legacy", status: "pending", draft: big },
      { id: "legacy-open-period", status: "pending", draft: { input: { applyPeriods: [{ deadline: { precision: "date_only", date: "2026-12-30" } }] } } },
      { id: "expired", status: "pending", draft: { input: { applyDeadline: { precision: "date_only", date: "2026-12-01" } } } },
      { id: "expired-due", status: "pending", draft: { input: {} }, due_at: "2026-12-11T12:00:00Z" },
      { id: "failed-expired", status: "failed", draft: { input: {} }, due_at: "2026-12-11T12:00:00Z" },
      { id: "linked", status: "pending", draft: big, lottery_id: "L1" },
      { id: "update", status: "pending", draft: big, kind: "update" },
      { id: "manual", status: "pending", draft: null, triage: "manual", manual_state: "open" },
      { id: "mixed", status: "pending", draft: null },
      { id: "registered", status: "pending", draft: { input: {}, autoApply: { review: { proposalId: "p5", action: "created" } } } },
      { id: "ask-human", status: "pending", draft: null },
    ];
    const proposals = [
      { candidate_id: "mixed", id: "p1", proposal_key: "waiting", decision: "none", human_review: null },
      { candidate_id: "mixed", id: "p2", proposal_key: "review", decision: "tentative", human_review: null },
      { candidate_id: "registered", id: "p5", proposal_key: "review", decision: "tentative", human_review: null },
      { candidate_id: "ask-human", id: "p3", proposal_key: "human", decision: "none", human_review: "確認" },
    ];
    const selects: string[] = [];
    const get = (o: unknown, path: string[]) => path.reduce<unknown>((a, k) => (a as Record<string, unknown> | null | undefined)?.[k], o);
    const project = (r: (typeof full)[number]) => ({ ...r, periods: get(r.draft, ["input", "applyPeriods"]) ?? null, deadline: get(r.draft, ["input", "applyDeadline"]) ?? null, auto_apply: get(r.draft, ["autoApply"]) ?? null, due_at: (r as { due_at?: string }).due_at ?? null });
    const from = vi.fn((table: string) => {
      let slim = false;
      let ids: string[] | null = null;
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: (cols: string) => { if (table === "collection_candidates") selects.push(cols); slim = cols === BADGE_COLS; return q; },
        eq: () => q, or: () => q, order: () => q,
        in: (col: string, v: string[]) => {
          if (table === "registration_proposals") return { is: async () => ({ data: proposals.filter((p) => v.includes(p.candidate_id)), error: null }) };
          if (col === "id") ids = v;
          return q;
        },
        not: async () => ({ data: full.filter((r) => ids?.includes(r.id) && get(r.draft, ["input"]) != null).map((r) => ({ id: r.id })), error: null }),
        range: async (a: number, b: number) => ({ data: full.slice(a, b + 1).map((r) => (slim ? project(r) : r)), error: null }),
      });
      return q;
    });
    const db = { from } as unknown as Db;
    const now = new Date("2026-12-12T10:00:00Z");
    for (const preview of [true, false]) {
      const list = await loadUserReviewCandidates(db, now, preview);
      expect(await countUserReviewCandidates(db, now, preview)).toBe(list.length);
    }
    expect((await loadUserReviewCandidates(db, now, true)).map((c) => c.id)).toEqual(["legacy", "legacy-open-period", "failed-expired", "manual", "mixed", "ask-human"]);
    // バッジの取得列に draft 全文（"draft" 単独の列）を含めない
    expect(BADGE_COLS.split(",")).not.toContain("draft");
  });
});
