import { describe, expect, it } from "vitest";
import { sameTarget, targetHashOf } from "./service";
import { FIELD_KEYS } from "@/lib/judgment/xsource/lottery-fields";
import { proposalKeyOf, validateItem, type ValidItem } from "./validate";

const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/p" });
const mk = (fields: Record<string, unknown>): ValidItem => {
  // item_no 省略（=1）・同じURL: 同じ候補・同じ提案キーになる条件
  // 登録は全項目の申告が必須。指定外の項目は「不明・記載なし」で埋める
  const all: Record<string, unknown> = {};
  for (const k of FIELD_KEYS) all[k] = { value: null, basis: "unknown", absence: "not_stated" };
  const v = validateItem({ source_url: "https://shop.example.invalid/p", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed", fields: { ...all, ...fields } });
  if (!v.ok) throw new Error(v.reason);
  return v.item;
};
const stored = (i: ValidItem) => ({ fields: i.fields as never, apply_unit: i.applyUnit });

describe("同じ候補・同じ item_no で対象の違う提案（合成データ）", () => {
  const shops = Array.from({ length: 9 }, (_, n) => mk({ product: obs("合成商品"), store: obs(`合成ショップ 合成${n}店`) }));
  const mail = mk({ product: obs("合成商品"), store: obs("合成ショップ") });

  it("元の提案キーは全件で同じ（衝突する条件）", () => {
    const keys = new Set([...shops, mail].map((i) => proposalKeyOf("K1", i)));
    expect(keys.size).toBe(1);
  });
  it("対象が違えば別の提案として扱い、別キー用の接尾も10件すべて異なる", () => {
    for (const s of shops) expect(sameTarget(stored(mail), s)).toBe(false);
    const hashes = new Set([...shops, mail].map(targetHashOf));
    expect(hashes.size).toBe(10);
  });
  it("同じ対象の再送は同じ提案（版の更新）で、接尾も再送で変わらない", () => {
    const again = mk({ product: obs("合成商品"), store: obs("合成ショップ　合成3店") });
    expect(sameTarget(stored(shops[3]), again)).toBe(true);
    expect(targetHashOf(again)).toBe(targetHashOf(shops[3]));
  });
  it("推測の値（inferred）は対象に含めない", () => {
    const inf = mk({ product: obs("合成商品"), store: { value: "合成ショップ 推測店", basis: "inferred", quote: "q", evidence_url: null } });
    expect(sameTarget(stored(inf), mk({ product: obs("合成商品") }))).toBe(true);
  });
});
