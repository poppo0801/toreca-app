import { describe, expect, it } from "vitest";
import { AUDIT_APPDATA_COLS, LOTTERY_APPDATA_COLS, loadAppData, type Db } from "./lottery-service";

/** 疑似DB: テーブルごとの select 文字列を記録する。lotteries は failFirst のとき最初の列指定だけエラーにする */
function fakeDb(failFirstLotteries: boolean) {
  const lotterySelects: string[] = [];
  const auditSelects: string[] = [];
  const db = {
    from(table: string) {
      let cols = "";
      const b: Record<string, unknown> = {};
      const result = () => {
        if (table === "audit_logs") auditSelects.push(cols);
        if (table === "lotteries") {
          lotterySelects.push(cols);
          if (failFirstLotteries && cols !== "*") return { data: null, error: { code: "42703" } };
        }
        return { data: [], error: null };
      };
      for (const m of ["eq", "is", "order", "limit", "in", "neq", "gte", "lte"]) b[m] = () => b;
      b.select = (c: string) => { cols = c; return b; };
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
      return b;
    },
  } as unknown as Db;
  return { db, lotterySelects, auditSelects };
}

describe("loadAppData の lotteries 列（Egress削減E3）", () => {
  it("merged_sources など表示に使わない大きい列を読まない", () => {
    const cols = LOTTERY_APPDATA_COLS.split(",");
    expect(cols).not.toContain("merged_sources");
    expect(cols).not.toContain("*");
    expect(cols).toEqual(expect.arrayContaining(["id", "update_history", "cautions", "requirement_details", "selectable_stores"]));
    expect(new Set(cols).size).toBe(cols.length);
  });
  it("通常は絞った列だけで1回取得する", async () => {
    const { db, lotterySelects } = fakeDb(false);
    await loadAppData(db, "h1");
    expect(lotterySelects).toEqual([LOTTERY_APPDATA_COLS]);
  });
  it("列エラーのときは全列で取り直し、読み込み自体は成功する", async () => {
    const { db, lotterySelects } = fakeDb(true);
    await expect(loadAppData(db, "h1")).resolves.toBeTruthy();
    expect(lotterySelects).toEqual([LOTTERY_APPDATA_COLS, "*"]);
  });
});

describe("loadAppData の audit_logs 列（Egress削減E3）", () => {
  it("before/after のJSON列を読まず、表示に使う列は含む", async () => {
    const cols = AUDIT_APPDATA_COLS.split(",");
    expect(cols).not.toContain("before_json");
    expect(cols).not.toContain("after_json");
    expect(cols).not.toContain("*");
    expect(cols).toEqual(expect.arrayContaining(["id", "actor_profile_id", "occurred_at", "entity_type", "entity_id", "action"]));
    const { db, auditSelects } = fakeDb(false);
    await loadAppData(db, "h1");
    expect(auditSelects).toEqual([AUDIT_APPDATA_COLS]);
  });
});
