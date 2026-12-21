import { describe, expect, it } from "vitest";
import { lotteryInputSchema } from "@/lib/lottery-input";
import { buildInput, productNames, splitChainStore } from "./register";
import { validateItem, type ValidItem } from "./validate";

const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/n" });
const item = (fields: Record<string, unknown>, over: Record<string, unknown> = {}): ValidItem => {
  const v = validateItem({ source_url: "https://shop.example.invalid/n", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed", fields, ...over });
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
