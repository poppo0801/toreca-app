import { describe, expect, it } from "vitest";
import { assessItem, dispositionOf, mergeHeldReasons, parseFlex } from "./sufficiency";
import type { ValidItem } from "./validate";
import { validateFull } from "./test-fixtures";

const NOW = new Date("2027-01-10T00:00:00+09:00");
const obs = (value: string, url = "https://shop.example.invalid/notice") => ({ value, basis: "observed", quote: "合成の引用", evidence_url: url });
const base = (over: Record<string, unknown> = {}, fieldOver: Record<string, unknown> = {}) => ({
  source_url: "https://shop.example.invalid/notice",
  decision: "register",
  apply_unit: "one_form_one",
  apply_unit_basis: "observed",
  fields: {
    product: obs("合成商品A"),
    store: obs("合成ストア 合成店"),
    deadline: obs("2027-01-20 23:59"),
    apply_method: obs("web"),
    sales_channel: obs("online"),
    ...fieldOver,
  },
  ...over,
});
const item = (over: Record<string, unknown> = {}, fieldOver: Record<string, unknown> = {}): ValidItem => {
  const v = validateFull(base(over, fieldOver));
  if (!v.ok) throw new Error(`fixture invalid: ${v.reason}`);
  return v.item;
};
const run = (i: ValidItem, url: "url_from_item" | "url_missing" | "short_unexpanded" | "shared_only_unverified" = "url_from_item") => assessItem(i, url, NOW);

describe("I3: 十分基準の再検証", () => {
  it("基準を満たす合成案件は理由なし・verified", () => {
    const a = run(item());
    expect(a.reasons).toEqual([]);
    expect(a.verified).toBe(true);
    expect(dispositionOf("register", a)).toBe("register_candidate");
  });

  it.each(["product", "store", "deadline", "apply_method"])("必須項目 %s を欠くと保留", (k) => {
    const f = base().fields as Record<string, unknown>;
    delete f[k];
    const v = validateFull({ ...base(), fields: f });
    if (!v.ok) throw new Error(v.reason);
    const a = run(v.item);
    expect(a.reasons).toContain(`srv_missing:${k}`);
    expect(dispositionOf("register", a)).toBe("held");
  });

  it("basis=inferred の必須項目は保留（observed ではない）", () => {
    const a = run(item({}, { deadline: { value: "2027-01-20", basis: "inferred", quote: "合成", evidence_url: null } }));
    expect(a.reasons).toContain("srv_not_observed:deadline");
  });

  it("X投稿のみを根拠とする案件は保留（クライアントの decision=register でも本登録しない）", () => {
    const x = "https://x.com/synthetic/status/1";
    const f = Object.fromEntries(Object.entries(base().fields).map(([k, v]) => [k, { ...(v as object), evidence_url: x }]));
    const v = validateFull({ ...base({ source_url: x, x_post_id: "123" }), fields: f });
    if (!v.ok) throw new Error(v.reason);
    const a = run(v.item);
    expect(a.reasons).toContain("srv_x_only_source");
    expect(a.verified).toBe(false);
  });

  it.each(["url_missing", "short_unexpanded", "shared_only_unverified"] as const)("url_status=%s は保留", (s) => {
    expect(run(item(), s).reasons).toContain(`srv_${s}`);
  });

  it("応募単位が不明・根拠が観測でない場合は保留（store_select と per_store の区別を含む）", () => {
    expect(run(item({ apply_unit: "unknown" })).reasons).toContain("srv_missing:apply_unit");
    expect(run(item({ apply_unit: "per_store", apply_unit_basis: "inferred" })).reasons).toContain("srv_not_observed:apply_unit");
  });

  it("store_select は対象店舗の列挙が必要", () => {
    expect(run(item({ apply_unit: "store_select" })).reasons).toContain("srv_missing:target_stores");
    expect(run(item({ apply_unit: "store_select" }, { target_stores: obs("合成店A、合成店B") })).reasons).toEqual([]);
  });

  it("対象地域の確認が無ければ保留", () => {
    const f = base().fields as Record<string, unknown>;
    delete f.sales_channel;
    const v = validateFull({ ...base(), fields: f });
    if (!v.ok) throw new Error(v.reason);
    expect(run(v.item).reasons).toContain("srv_region_unconfirmed");
  });

  it("日時の矛盾: 締切が過去・応募開始より前は保留。解釈できない日付も保留", () => {
    expect(run(item({}, { deadline: obs("2027-01-05") })).reasons).toContain("srv_deadline_past");
    expect(run(item({}, { apply_start: obs("2027-01-25") })).reasons).toContain("srv_deadline_before_start");
    expect(run(item({}, { deadline: obs("2027-02-30") })).reasons).toContain("srv_deadline_unparseable");
  });

  it("applications つきなら締切経過でも保留にしない。applications なしは従来どおり保留", () => {
    const apps = [{ applicant: "合成太郎", status: "applied", applied_at: "2027-01-01T10:00" }];
    const withApps = run(item({ applications: apps }, { deadline: obs("2027-01-05") }));
    expect(withApps.reasons).toEqual([]);
    expect(dispositionOf("register", withApps)).toBe("register_candidate");
    expect(run(item({ applications: [] }, { deadline: obs("2027-01-05") })).reasons).toContain("srv_deadline_past");
    // 他の条件は従来どおり: 応募状況つきでも一次情報なし・日付解釈不能は保留
    expect(run(item({ applications: apps }, { deadline: obs("2027-02-30") })).reasons).toContain("srv_deadline_unparseable");
    expect(run(item({ applications: apps }, { deadline: obs("2027-01-05") }), "url_missing").reasons).toContain("srv_url_missing");
  });

  it("日付のみの締切は当日いっぱい有効", () => {
    expect(run(item({}, { deadline: obs("2027-01-10") })).reasons).toEqual([]);
  });

  it("unknowns に登録可否を左右する項目が残れば保留。数量・価格の不明は可", () => {
    expect(run(item({ unknowns: [{ what: "deadline", why: "未確認" }] })).reasons).toContain("srv_unknown:deadline");
    expect(run(item({ unknowns: [{ what: "対象店舗", why: "一覧未取得" }] })).reasons.some((r) => r.startsWith("srv_unknown:"))).toBe(true);
    expect(run(item({ unknowns: [{ what: "quantity", why: "記載なし" }, { what: "price", why: "記載なし" }] })).reasons).toEqual([]);
  });

  it("possibly_same 相当（fields 以外）では止まらない。Museが tentative なら仮登録、exclude/none は対象外", () => {
    const a = run(item());
    expect(dispositionOf("tentative", a)).toBe("provisional");
    expect(dispositionOf("exclude", a)).toBe("not_applicable");
    expect(dispositionOf("none", a)).toBe("not_applicable");
  });

  it("held_reasons はサーバーの理由が先頭・16件上限・重複なし", () => {
    const m = mergeHeldReasons(["srv_a"], ["muse_x", "srv_a", ...Array.from({ length: 20 }, (_, i) => `m${i}`)]);
    expect(m[0]).toBe("srv_a");
    expect(m.length).toBe(16);
    expect(new Set(m).size).toBe(16);
  });

  it("parseFlex: 形式外・存在しない日付は null", () => {
    expect(parseFlex("2027-01-20 12:00")?.precision).toBe("date_time");
    expect(parseFlex("2027-01-20")?.precision).toBe("date_only");
    expect(parseFlex("来週")).toBeNull();
    expect(parseFlex("2027-01-20 25:00")).toBeNull();
  });
});
