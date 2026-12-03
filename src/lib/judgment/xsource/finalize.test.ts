import { describe, expect, it, vi } from "vitest";
import { parsePlan, runFinalize, shortlist, verifyPlan, type FinalizeAi, type FinalizeInput } from "./finalize";

/** 架空データ。AIは呼ばない（出力の形・客観的な整合・やり直しだけを確かめる） */
const TEXT = "【ホビー架空堂 オンライン】拡張パック「青い海」抽選販売 受付 12/5 23:59まで 当選発表 12/8 発送のみ";
const input = (o: Partial<FinalizeInput> = {}): FinalizeInput => ({
  now: "2026-12-03 10:00",
  fields: { deadline: { value: "2026-12-05 23:59", quote: "受付 12/5 23:59まで" } },
  decision: "register",
  verified: true,
  unknowns: [],
  sources: [{ label: "投稿", text: TEXT }],
  region: null,
  chains: [{ id: "c1", name: "ホビー架空堂", aliases: [] }],
  stores: [{ id: "s1", chainId: "c1", name: "本店", prefecture: "大阪府", online: false }],
  products: [{ id: "p1", name: "拡張パック 青い海", aliases: [] }],
  targets: [],
  ...o,
});
const raw = (o: Record<string, unknown> = {}) => ({
  action: "create", reason: "新しい抽選", missing: "", quote: "抽選販売", targetId: null, groupWith: null,
  chain: { masterId: "c1", name: "ホビー架空堂", isNew: false, why: "同じ" },
  channel: "online", storeMode: "none", stores: [],
  products: [{ masterId: "p1", name: "拡張パック 青い海", isNew: false, quantity: 1, unit: "box" }],
  multiMode: "single", changes: [], ...o,
});
const target = (o: Record<string, unknown> = {}) => ({ id: "t1", kind: "lottery", state: "registered", chain: "ホビー架空堂", store: null, storeMode: null, selectableStores: [], products: [], applyStart: null, applyDeadline: null, result: null, sourceUrls: [], ...o }) as unknown as FinalizeInput["targets"][number];
const check = (o: Record<string, unknown>, i = input()) => verifyPlan(parsePlan(raw(o))!, i);

describe("登録内容の最終判断", () => {
  it("店舗の無い通販だけの抽選は、そのまま登録できる", () => {
    expect(check({})).toEqual([]);
  });
  it("マスターに無い系列・商品でも、名前が原文にあれば新しく登録できる（原文に無い名前は通さない）", () => {
    const isNew = { chain: { masterId: null, name: "ホビー架空堂", isNew: true, why: "" }, products: [{ masterId: null, name: "拡張パック「青い海」", isNew: true, quantity: 1, unit: null }] };
    expect(check(isNew, input({ chains: [], stores: [], products: [] }))).toEqual([]);
    expect(check({ products: [{ masterId: null, name: "赤い山", isNew: true, quantity: 1, unit: null }] }).join()).toContain("原文に無い");
  });
  it("一覧に無いID・別の系列の店舗・数の合わない形は不整合", () => {
    expect(check({ chain: { masterId: "c9", name: "x", isNew: false, why: "" } }).join()).toContain("系列");
    expect(check({ storeMode: "fixed", stores: [] }).join()).toContain("fixed");
    expect(check({ multiMode: "all" }).join()).toContain("multiMode");
    const i = input({ chains: [{ id: "c1", name: "ホビー架空堂", aliases: [] }, { id: "c2", name: "別", aliases: [] }], stores: [{ id: "s2", chainId: "c2", name: "本店", prefecture: "", online: false }] });
    expect(check({ storeMode: "fixed", stores: [{ masterId: "s2", name: "本店", prefecture: "" }] }, i).join()).toContain("系列の店舗ではない");
  });
  it("結び付け・更新の相手は、登録済みの抽選だけ（未登録の候補を相手にできない）", () => {
    expect(check({ action: "link", targetId: "t1" }, input({ targets: [target()] }))).toEqual([]);
    expect(check({ action: "link", targetId: "t1" }, input({ targets: [target({ kind: "proposal", state: "unregistered" })] })).join()).toContain("登録済みの抽選ではない");
    expect(check({ action: "link", targetId: "t9" }, input({ targets: [target()] })).join()).toContain("一覧に無い");
  });
  it("更新は、原文の引用と日時の形式を確かめる", () => {
    const i = input({ targets: [target()] });
    const c = { field: "deadline", value: "2026-12-05 23:59", quote: "受付 12/5 23:59まで" };
    expect(check({ action: "update", targetId: "t1", changes: [c] }, i)).toEqual([]);
    expect(check({ action: "update", targetId: "t1", changes: [] }, i).join()).toContain("changes が空");
    expect(check({ action: "update", targetId: "t1", changes: [{ ...c, value: "2026-02-31" }] }, i).join()).toContain("形式");
    expect(check({ action: "update", targetId: "t1", changes: [{ ...c, quote: "受付 12/9まで延長" }] }, i).join()).toContain("原文に無い");
  });
  it("除外は、原文の引用が要る", () => {
    expect(check({ action: "exclude", quote: "抽選販売" })).toEqual([]);
    expect(check({ action: "exclude", quote: "受付は終了しました" }).join()).toContain("原文に無い");
  });
  it("文章に混ざった呼び出しの記号は落とす", () => {
    expect(parsePlan(raw({ reason: "商品を決められない。</reason> <parameter n" }))!.reason).toBe("商品を決められない。");
  });
  it("形になっていない出力は null", () => {
    expect(parsePlan(null)).toBeNull();
    expect(parsePlan({ action: "delete" })).toBeNull();
  });
  it("shortlist は、件数が少なければ全部・多ければ近い順に渡す", () => {
    const all = Array.from({ length: 30 }, (_, k) => ({ id: `x${k}`, name: `無関係${k}`, aliases: [] as string[] }));
    all.push({ id: "hit", name: "架空堂", aliases: [] });
    expect(shortlist("ホビー架空堂", all, 5)[0].id).toBe("hit");
    expect(shortlist("x", all, 50)).toHaveLength(31);
  });
});

describe("最終判断の実行", () => {
  const ai = (...outs: (unknown | null)[]): FinalizeAi => {
    const fn = vi.fn(async () => {
      const o = outs.shift();
      return o === null || o === undefined ? null : { raw: o, costJpy: 0.4 };
    });
    return Object.assign(fn, { worstCostJpy: () => 1, model: "stub" }) as unknown as FinalizeAi;
  };
  it("不整合があれば、内容を伝えて1回だけやり直す", async () => {
    const a = ai(raw({ multiMode: "all" }), raw());
    const r = await runFinalize(a, input());
    expect(r).toMatchObject({ ok: true, issues: [], calls: 2, costJpy: 0.8 });
    expect((a as unknown as ReturnType<typeof vi.fn>).mock.calls[1][0].feedback.join()).toContain("multiMode");
  });
  it("費用の上限を超えるやり直しはしない・呼び出しの失敗は保留と区別する", async () => {
    expect(await runFinalize(ai(raw({ multiMode: "all" }), raw()), input(), { maxCostJpy: 1 })).toMatchObject({ ok: true, calls: 1 });
    expect(await runFinalize(ai(null), input())).toMatchObject({ ok: false });
  });
});
