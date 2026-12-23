import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadMasterEntries, MASTER_PAGE_SIZE } from "@/lib/server/master-identity/alias-service";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const calls: Record<string, number> = {};
  const db = {
    from(name: string) {
      let from = 0;
      let to = Infinity;
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: (f: number, t: number) => { from = f; to = t; return q; },
        then: (res: (v: unknown) => void) => { calls[name] = (calls[name] ?? 0) + 1; res({ data: (tables[name] ?? []).slice(from, to + 1), error: null }); },
      };
      return q;
    },
  };
  return { db: db as never, calls };
}

describe("loadMasterEntries（ページ送り）", () => {
  it("1ページを超えるマスター・別名も全件読み、別名を正しい親へ結び付ける", async () => {
    const n = MASTER_PAGE_SIZE + 5;
    const chains = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `店${i}`, archived_at: null, is_provisional: false }));
    const aliases = Array.from({ length: n * 2 }, (_, i) => ({ id: `a${i}`, chain_id: `c${i % n}`, alias: `別名${i}`, status: i % 2 ? "inferred" : null, source: null }));
    const { db, calls } = fakeDb({ chains, chain_aliases: aliases });
    const r = await loadMasterEntries(db, "h", "chain");
    expect(r).toHaveLength(n);
    expect(r[n - 1]!.aliases).toHaveLength(2);
    expect(r[0]!.aliases![0]).toEqual({ text: "別名0", status: "confirmed", source: "legacy" });
    expect(r[1]!.aliases![0]!.status).toBe("inferred");
    expect(calls.chains).toBe(2);
  });
  it("商品は official_name を name にし、封印・仮の印を保つ", async () => {
    const { db } = fakeDb({ products: [{ id: "p1", official_name: "商品A", archived_at: "x", is_provisional: true }], product_aliases: [{ id: "1", product_id: "p1", alias: "A", status: "confirmed", source: "manual" }] });
    expect(await loadMasterEntries(db, "h", "product")).toEqual([{ id: "p1", name: "商品A", archived: true, provisional: true, aliases: [{ text: "A", status: "confirmed", source: "manual" }] }]);
  });
});
