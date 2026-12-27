import { describe, expect, it } from "vitest";
import { lotteryInputSchema } from "@/lib/lottery-input";
import { museReasonLabel } from "@/lib/muse-reason-label";
import { buildInput, splitPrefecture } from "./register";
import { assessItem, dispositionOf } from "./sufficiency";
import { validateFull } from "./test-fixtures";
import type { ValidItem } from "./validate";

const NOW = new Date("2027-01-10T00:00:00+09:00");
const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/n" });
const item = (fields: Record<string, unknown>, over: Record<string, unknown> = {}): ValidItem => {
  const v = validateFull({
    source_url: "https://shop.example.invalid/n", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed",
    fields: { product: obs("合成商品"), store: obs("合成ストア 合成店"), deadline: obs("2099-01-20 23:59"), apply_method: obs("web"), sales_channel: obs("online"), ...fields }, ...over,
  });
  if (!v.ok) throw new Error(v.reason);
  return v.item;
};
const none = (absence: string) => ({ value: null, basis: "unknown", quote: null, absence });
const resolved = { chainId: null, chainName: "合成ストア", storeName: "合成店", productIds: [null], names: ["合成商品"], flags: [] };

describe("P0-2 発表日・購入期限の扱い", () => {
  it.each(["result_at", "purchase_end"])("%s: 記載なし・未発表は登録可", (k) => {
    for (const absence of ["not_stated", "not_announced"]) {
      const a = assessItem(item({ [k]: none(absence) }), "url_from_item", NOW);
      expect(a.reasons).toEqual([]);
      expect(dispositionOf("register", a)).toBe("register_candidate");
    }
  });
  it.each(["result_at", "purchase_end"])("%s: 読めない・随時は保留し、理由を日本語で表示する", (k) => {
    for (const absence of ["unreadable", "anytime"]) {
      const a = assessItem(item({ [k]: none(absence) }), "url_from_item", NOW);
      expect(dispositionOf("register", a)).toBe("held");
      expect(a.reasons.some((r) => r.endsWith(`:${k}`))).toBe(true);
      expect(a.reasons.map(museReasonLabel).every((l) => !/^srv_|^[a-z_:]+$/.test(l))).toBe(true);
    }
    expect(museReasonLabel(`srv_unreadable:${k}`)).toContain("読み取れていません");
  });
});

describe("P0-3 登録時の項目落ち解消", () => {
  it("result_end・受取期間・価格・受取場所・応募先URL・都道府県つき対象店舗が登録入力に残る", () => {
    const i = item(
      {
        result_end: obs("2099-01-25"), receive_start: obs("2099-02-01"), receive_end: obs("2099-02-10 20:00"), price: obs("1,100円"), receive_place: obs("合成店カウンター"),
        apply_url: obs("https://shop.example.invalid/apply"), target_stores: obs("合成A店（東京都）、合成B店(大阪府)"),
      },
      { apply_unit: "store_select" },
    );
    const input = buildInput(i, resolved, NOW);
    expect(lotteryInputSchema.safeParse(input).success).toBe(true);
    expect(input.resultEndDate).toBe("2099-01-25");
    expect(input.receiveStart).toMatchObject({ precision: "date_only", date: "2099-02-01" });
    expect(input.receiveDeadline).toMatchObject({ precision: "date_time", date: "2099-02-10", time: "20:00" });
    expect(input.procedureSplit).toBe(true);
    expect(input.memo).toContain("価格: 1,100円");
    expect(input.memo).toContain("受取場所: 合成店カウンター");
    expect(input.sourceUrls).toContain("https://shop.example.invalid/apply");
    expect(input.selectableStores).toEqual([{ name: "合成A店", prefecture: "東京都" }, { name: "合成B店", prefecture: "大阪府" }]);
  });
  it("受取期間が無ければ購入／受取は分離しない", () => {
    expect(buildInput(item({}), resolved, NOW).procedureSplit).toBe(false);
  });
  it("splitPrefecture: 都道府県が無ければ空のまま", () => {
    expect(splitPrefecture("合成C店")).toEqual({ name: "合成C店", prefecture: "" });
  });
});
