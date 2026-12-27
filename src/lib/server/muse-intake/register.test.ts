import { describe, expect, it } from "vitest";
import { lotteryInputSchema } from "@/lib/lottery-input";
import { buildInput, matchStore, museDedupeKey, productNames, resolveMasters, RouteContext, splitChainStore, type StoreEntry } from "./register";
import type { Db } from "@/lib/server/lottery-service";
import type { ValidItem } from "./validate";
import { validateFull } from "./test-fixtures";

const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/n" });
const item = (fields: Record<string, unknown>, over: Record<string, unknown> = {}): ValidItem => {
  const v = validateFull({ source_url: "https://shop.example.invalid/n", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed", fields, ...over });
  if (!v.ok) throw new Error(v.reason);
  return v.item;
};
const NOW = new Date("2027-01-10T00:00:00+09:00");

describe("I3: 登録入力の組み立て", () => {
  it("観測の値だけを使い、不明な項目は推測で埋めない（数量不明は仮置き＋メモ・確認が必要な項目は未確認として記録）", () => {
    const i = item({ product: obs("合成商品"), store: obs("合成ストア 合成店"), deadline: obs("2099-01-20 23:59"), apply_method: obs("web") });
    const r = { chainId: null, chainName: "合成ストア", storeName: "合成店", productIds: [null], names: ["合成商品"], flags: [] };
    const input = buildInput(i, r, NOW);
    expect(lotteryInputSchema.safeParse(input).success).toBe(true);
    expect(input.applyDeadline).toEqual({ precision: "date_time", date: "2099-01-20", time: "23:59" });
    expect(input.resultDate.precision).toBe("unknown");
    expect(input.memo).toContain("数量・単位は未確認");
    expect(input.unconfirmedFields).toEqual(expect.arrayContaining(["limitBasis", "receiveMethod"]));
    expect(input.unconfirmedFields).not.toContain("applyMethod");
  });

  it("inferred の値は使わない", () => {
    const i = item({ product: obs("合成商品"), store: obs("合成店"), deadline: obs("2099-01-20"), apply_method: obs("web"), result_at: { value: "2099-02-01", basis: "inferred", quote: "合成", evidence_url: null } });
    const input = buildInput(i, { chainId: null, chainName: "合成店", storeName: "", productIds: [null], names: ["合成商品"], flags: [] }, NOW);
    expect(input.resultDate.precision).toBe("unknown");
    expect(input.storeMode).toBe("none");
  });

  it("store_select は選択可能店舗の列挙を使う", () => {
    const i = item({ product: obs("合成商品"), store: obs("合成ストア"), deadline: obs("2099-01-20"), apply_method: obs("web"), target_stores: obs("A店、B店") }, { apply_unit: "store_select" });
    const input = buildInput(i, { chainId: null, chainName: "合成ストア", storeName: "", productIds: [null], names: ["合成商品"], flags: [] }, NOW);
    expect(input.storeMode).toBe("select_on_apply");
    expect((input.selectableStores ?? []).map((s) => s.name)).toEqual(["A店", "B店"]);
    expect(lotteryInputSchema.safeParse(input).success).toBe(true);
  });

  it("商品名・系列店舗の分割", () => {
    expect(productNames("商品AAA／商品BBB")).toEqual(["商品AAA", "商品BBB"]);
    expect(productNames("A/B")).toEqual(["A/B"]);
    expect(splitChainStore("合成ストア 渋谷店", [{ id: "1", name: "合成ストア" }])).toEqual({ chain: "合成ストア", store: "渋谷店" });
    expect(splitChainStore("未知の店", [{ id: "1", name: "合成ストア" }])).toEqual({ chain: "未知の店", store: "" });
  });
});

describe("店舗マスターからの系列解決（合成データ）", () => {
  const chains = [{ id: "c1", name: "カードボックス" }, { id: "c2", name: "カードボックス" }];
  const stores: StoreEntry[] = [
    { id: "s1", chainId: "c1", name: "京都店", prefecture: "京都府" },
    { id: "s2", chainId: "c2", name: "大阪店", prefecture: "大阪府" },
    { id: "s3", chainId: "c1", name: "同名店", prefecture: "" },
    { id: "s4", chainId: "c2", name: "同名店", prefecture: "" },
  ];
  const ctxOf = () => {
    let storeReads = 0;
    const db = {
      from: (table: string) => {
        if (table === "stores") storeReads++;
        const rows = table === "stores" ? stores.map((s) => ({ id: s.id, chain_id: s.chainId, name: s.name, prefecture: s.prefecture })) : [];
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "is", "order"]) q[m] = () => q;
        q.range = () => Promise.resolve({ data: rows, error: null });
        return q;
      },
    } as unknown as Db;
    const ctx = new RouteContext(db, "h", NOW, {});
    // 系列マスターは合成データを直接返す（商品は使わない）
    (ctx as unknown as { mastersOf: unknown }).mastersOf = async () => chains;
    return { ctx, reads: () => storeReads };
  };
  const base = { product: obs("合成商品"), deadline: obs("2099-01-20"), apply_method: obs("web") };

  it("同名系列でも、登録済みの店舗が一意なら系列と店舗IDを採用し保留にしない（カードボックス京都店相当）", async () => {
    const { ctx } = ctxOf();
    const r = await resolveMasters(ctx, item({ ...base, store: obs("カードボックス京都店") }));
    expect(r.flags).toEqual([]);
    expect(r.chainId).toBe("c1");
    expect(r.storeId).toBe("s1");
    const input = buildInput(item({ ...base, store: obs("カードボックス京都店") }), r, NOW);
    expect(input.store.id).toBe("s1");
    expect(input.chain.id).toBe("c1");
  });

  it("店舗名だけでも一意なら解決し、店舗マスターはバッチ内で1回だけ読む", async () => {
    const { ctx, reads } = ctxOf();
    const r1 = await resolveMasters(ctx, item({ ...base, store: obs("京都店") }));
    const r2 = await resolveMasters(ctx, item({ ...base, store: obs("大阪店") }));
    expect([r1.chainId, r2.chainId]).toEqual(["c1", "c2"]);
    expect(reads()).toBe(1);
  });

  it("店舗でも決まらない（未登録・複数一致）ときは従来どおり保留", async () => {
    const { ctx } = ctxOf();
    expect((await resolveMasters(ctx, item({ ...base, store: obs("カードボックス札幌店") }))).flags).toContain("srv_master_ambiguous:chain");
    expect((await resolveMasters(ctx, item({ ...base, store: obs("同名店") }))).flags).toContain("srv_master_ambiguous:chain");
  });

  it("店舗の系列と明示された系列名が食い違うときは上書きせず保留", async () => {
    const { ctx } = ctxOf();
    const other = { ...ctx } as unknown as RouteContext;
    (ctx as unknown as { mastersOf: unknown }).mastersOf = async () => [...chains, { id: "c9", name: "別の系列" }];
    const r = await resolveMasters(other, item({ ...base, chain: obs("別の系列"), store: obs("京都店") }));
    expect(r.flags).toContain("srv_master_ambiguous:chain_store_mismatch");
    expect(r.storeId ?? null).toBeNull();
  });

  it("matchStore: 系列が確定していれば同名店を絞り込む", () => {
    expect(matchStore(["同名店"], stores, chains, "c2")?.id).toBe("s4");
    expect(matchStore(["同名店"], stores, chains, null)).toBeNull();
  });
});

describe("museDedupeKey（店舗別の提案を通販の抽選と混ぜない・合成データ）", () => {
  const base = (store: { id: string | null; name: string }, mode: "fixed" | "none" = "fixed") =>
    ({ chain: { id: "c1", name: "合成チェーン" }, store: { ...store, prefecture: "" }, noStore: mode === "none", storeMode: mode, items: [{ product: { id: "p1", name: "商品" } }], applyDeadline: { precision: "date_only", date: "2027-01-20" } }) as never;
  it("店舗IDが無くても店舗名が違えば別のキー。通販（店舗なし）とも別", () => {
    const a = museDedupeKey(base({ id: null, name: "秋葉原店" }));
    const b = museDedupeKey(base({ id: null, name: "渋谷店" }));
    const mail = museDedupeKey(base({ id: null, name: "" }, "none"));
    expect(new Set([a, b, mail]).size).toBe(3);
    expect(a?.split("|")).toHaveLength(4);
  });
  it("店舗IDがあるときは従来のキーのまま", () => {
    expect(museDedupeKey(base({ id: "s1", name: "秋葉原店" }))).toBe("c1|s1|p1|2027-01-20");
  });
});
