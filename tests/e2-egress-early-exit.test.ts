// E2: 保留・ブックマーク・修復で、対象0件の回や不要な列（draft / last_good 全体）を読まないことの確認（クエリ発行の記録。DB不要）。
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { runHoldPass } from "@/lib/server/collector/hold";
import { refreshBookmarkStates } from "@/lib/server/collector/bookmark-track";
import { repairQueue } from "@/lib/server/shadow/worker";

type Call = { table: string; select: string; ops: string[] };

function fakeDb(data: Record<string, unknown[]>) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, select: "", ops: [] };
      calls.push(call);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 簡易のクエリビルダー
      const b: any = { select(c: string) { call.select = c; return b; } };
      for (const m of ["eq", "in", "is", "not", "or", "lte", "lt", "order", "limit", "overlaps", "update", "upsert", "maybeSingle"]) b[m] = (...a: unknown[]) => { call.ops.push(`${m}:${a.join(",")}`); return b; };
      b.then = (res: (v: unknown) => void) => res({ data: data[table] ?? [], error: null });
      return b;
    },
  };
  return { db, calls };
}

describe("E2 早期終了", () => {
  it("runHoldPass: 期限到来が0件なら draft を読まない", async () => {
    const { db, calls } = fakeDb({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テスト用
    const r = await runHoldPass({ db, householdId: "h", now: new Date(), decisionEngine: "legacy" } as any, { max: 5, timeLeft: () => 60_000 });
    expect(r.checked).toBe(0);
    expect(calls.every((c) => !c.select.includes("draft"))).toBe(true);
  });

  it("refreshBookmarkStates: 未解決が0件なら候補を読まない", async () => {
    const { db, calls } = fakeDb({ x_bookmark_posts: [] });
    expect(await refreshBookmarkStates(db as never, "h", new Date())).toBe(0);
    expect(calls.some((c) => c.table === "collection_candidates")).toBe(false);
  });

  it("refreshBookmarkStates: 候補は draft 全体でなく必要なJSON部分だけ、100件単位で読む", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ id: `r${i}`, post_id: `${i}`, state: "fetched_pending", reason: "", post_url: `u${i}`, retry_count: 0 }));
    const { db, calls } = fakeDb({ x_bookmark_posts: rows });
    await refreshBookmarkStates(db as never, "h", new Date());
    const cand = calls.filter((c) => c.table === "collection_candidates");
    expect(cand).toHaveLength(3);
    for (const c of cand) {
      expect(c.select).not.toMatch(/(^|,)draft(,|$)/);
      expect(c.select).toContain("draft->input->applyPeriods");
    }
  });

  it("repairQueue: draft を読まず、last_good は evidence の部分だけ", async () => {
    const { db, calls } = fakeDb({ shadow_settings: [{ household_id: "h" }] });
    // 新方式の世帯でないと候補を読まない（従来どおり）。ここでは候補の取得に到達しないことも許容し、draft・last_good 全体が無いことだけ確認する
    await repairQueue(db as never, new Date());
    for (const c of calls) {
      expect(c.select).not.toMatch(/(^|,)draft(,|$)/);
      expect(c.select).not.toMatch(/(^|,)last_good(,|$)/);
    }
  });
});
