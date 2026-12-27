import { describe, expect, it } from "vitest";
import { dedupeKeyOf, inputHashOf, requestHashOf, validateEnvelope, validateItem } from "./validate";
import { FIELD_KEYS } from "@/lib/judgment/xsource/lottery-fields";
import { withAllFields } from "./test-fixtures";

const base = () => withAllFields({ source_url: "https://example.invalid/a?utm_source=x", decision: "tentative", fields: { store: { value: "テスト店", basis: "observed", quote: "テスト店で抽選" } } });
const ok = (o: unknown) => {
  const r = validateItem(o);
  if (!r.ok) throw new Error(r.reason);
  return r.item;
};
const reason = (o: unknown) => {
  const r = validateItem(o);
  return r.ok ? "ok" : r.reason;
};

describe("I2 validateItem（合成データ）", () => {
  it("正常: URLを正規化し、dedupe_key はサーバー算出", () => {
    const i = ok(base());
    expect(i.sourceUrl).toBe("https://example.invalid/a");
    expect(dedupeKeyOf(i)).toBe("https://example.invalid/a");
    expect(dedupeKeyOf(ok({ ...base(), x_post_id: "123456" }))).toBe("x:123456");
  });
  it("世帯ID・proposal_key等の未知プロパティは拒否", () => {
    expect(reason({ ...base(), household_id: "x" })).toBe("unknown_property");
    expect(reason({ ...base(), proposal_key: "x" })).toBe("unknown_property");
  });
  it("識別（x_post_id / source_url）が無ければ拒否。URLは http/https のみ・最大5件", () => {
    expect(reason({ decision: "none", fields: {} })).toBe("identity_missing");
    expect(reason({ ...base(), source_url: "javascript:alert(1)" })).toBe("invalid_url");
    expect(reason({ ...base(), source_url: "ftp://example.invalid/a" })).toBe("invalid_url");
    expect(reason({ ...base(), source_urls: Array.from({ length: 6 }, (_, n) => `https://example.invalid/${n}`) })).toBe("too_many_urls");
    expect(reason({ ...base(), x_post_id: "abc" })).toBe("invalid_x_post_id");
  });
  it("列挙値・長さ・日時", () => {
    expect(reason({ ...base(), decision: "approve" })).toBe("invalid_decision");
    expect(reason({ ...base(), apply_unit: "x" })).toBe("invalid_apply_unit");
    expect(reason({ ...base(), item_no: 0 })).toBe("invalid_item_no");
    expect(reason({ ...base(), item_label: "あ".repeat(121) })).toBe("invalid_item_label");
    expect(reason({ ...base(), fetched_at: "not-a-date" })).toBe("invalid_fetched_at");
    expect(reason({ ...base(), fetched_at: "2026-13-40T00:00:00Z" })).toBe("invalid_fetched_at");
    expect(ok({ ...base(), fetched_at: "2026-12-01T00:00:00+09:00" }).fetchedAt).toBe("2026-11-30T15:00:00.000Z");
  });
  it("fields: キー許可リスト・observedは根拠必須", () => {
    expect(reason({ ...base(), fields: { evil: { value: "x", basis: "unknown" } } })).toBe("invalid_field_key");
    expect(reason({ ...base(), fields: { store: { value: "x", basis: "observed" } } })).toBe("observed_needs_evidence");
    expect(reason({ ...base(), fields: { ...base().fields, store: { value: "x", basis: "observed", evidence_url: "https://example.invalid/e" } } })).toBe("ok");
    expect(reason({ ...base(), fields: { store: { value: "x", basis: "guess" } } })).toBe("invalid_basis");
    expect(reason({ ...base(), fields: { apply_unit: { value: "zzz", basis: "unknown" } } })).toBe("invalid_field_value");
    expect(reason({ ...base(), fields: { store: { value: "x", basis: "inferred", absence: "??" } } })).toBe("invalid_absence");
  });
});

describe("P0-1 全項目申告の強制", () => {
  it("全24キーが揃い、値の無い項目に absence があれば通過", () => {
    expect(reason(base())).toBe("ok");
    expect(Object.keys(base().fields)).toHaveLength(FIELD_KEYS.length);
  });
  it("キー欠落は invalid_fields（register / tentative）", () => {
    for (const decision of ["register", "tentative"]) {
      const f: Record<string, unknown> = { ...base().fields };
      delete f.price;
      expect(reason({ ...base(), decision, fields: f })).toBe("invalid_fields");
    }
  });
  it("absence の無い unknown は invalid_fields", () => {
    const f = { ...base().fields, result_at: { value: null, basis: "unknown" } };
    expect(reason({ ...base(), fields: f })).toBe("invalid_fields");
  });
  it("値が無いのに basis=unknown でない申告も invalid_fields", () => {
    const f = { ...base().fields, price: { value: null, basis: "inferred", absence: "not_stated" } };
    expect(reason({ ...base(), fields: f })).toBe("invalid_fields");
  });
  it("exclude / none は全項目申告を要求しない", () => {
    expect(reason({ ...base(), decision: "exclude", fields: {} })).toBe("ok");
  });
});

describe("I2 ハッシュ・バッチ形式", () => {
  it("入力ハッシュは同一内容で同じ・変化で変わる（キー順・fetched_atに依らない）", () => {
    const a = ok(base());
    const b = ok({ fields: base().fields, decision: "tentative", source_url: "https://example.invalid/a", fetched_at: "2026-12-01T00:00:00Z" });
    expect(inputHashOf(a)).toBe(inputHashOf(b));
    expect(inputHashOf(a)).toMatch(/^[0-9a-f]{16}$/);
    expect(inputHashOf(ok({ ...base(), decision: "register" }))).not.toBe(inputHashOf(a));
    expect(requestHashOf({ a: 1, b: 2 })).toBe(requestHashOf({ b: 2, a: 1 }));
  });
  it("バッチ全体: 50件上限・必須キー・未知キー拒否", () => {
    const item = base();
    expect(validateEnvelope({ batch_id: "b", idempotency_key: "k", proposals: [item] }).ok).toBe(true);
    expect(validateEnvelope({ batch_id: "b", idempotency_key: "k", proposals: Array(51).fill(item) }).ok).toBe(false);
    expect(validateEnvelope({ batch_id: "b", idempotency_key: "k", proposals: [] }).ok).toBe(false);
    expect(validateEnvelope({ batch_id: "b", proposals: [item] }).ok).toBe(false);
    expect(validateEnvelope({ batch_id: "b", idempotency_key: "k", proposals: [item], household_id: "x" }).ok).toBe(false);
  });
});
