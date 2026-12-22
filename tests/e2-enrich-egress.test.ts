// E2: enrichFromListings は、対象が無い回に draft を読まない（クエリ発行の確認）。DB不要。
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { enrichFromListings } from "@/lib/server/collector/enrich";

type Call = { table: string; select: string; ops: string[] };

function fakeDb(lightRows: { id: string }[], fullRows: unknown[] = []) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, select: "", ops: [] };
      calls.push(call);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 簡易のクエリビルダー
      const b: any = {
        select(c: string) { call.select = c; return b; },
        update() { call.ops.push("update"); return b; },
      };
      for (const m of ["eq", "in", "not", "or", "limit"]) b[m] = (...a: unknown[]) => { call.ops.push(`${m}:${a.join(",")}`); return b; };
      b.then = (res: (v: unknown) => void) => res({ data: call.select === "id" ? lightRows : table === "collection_sources" ? [] : fullRows, error: null });
      return b;
    },
  };
  return { db, calls };
}

describe("E2 enrichFromListings 早期終了", () => {
  it("対象が0件の回は draft を読まない（1回の軽い取得だけ）", async () => {
    const { db, calls } = fakeDb([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テスト用
    const r = await enrichFromListings({ db, householdId: "h", now: new Date(), decisionEngine: "legacy" } as any, { max: 5 });
    expect(r).toEqual({ checked: 0, enriched: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].select).toBe("id");
    expect(calls.some((c) => c.select.includes("draft"))).toBe(false);
  });

  it("対象があるときだけ、その id に限って draft を読む", async () => {
    const { db, calls } = fakeDb([{ id: "c1" }], []);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テスト用
    await enrichFromListings({ db, householdId: "h", now: new Date(), decisionEngine: "legacy" } as any, { max: 5 });
    const full = calls.filter((c) => c.select.includes("draft"));
    expect(full).toHaveLength(1);
    expect(full[0].ops).toContain("in:id,c1");
  });
});
