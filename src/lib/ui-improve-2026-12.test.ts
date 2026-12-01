import { describe, expect, it } from "vitest";
import { needsQuantityInput, quantityError, receiveTargets } from "@/lib/receive-quantity";
import { isAwardClosed, wonProgress } from "@/lib/lottery-flow";
import { sortHistory, surveyHistory, surveyStores, filterSurveyStores } from "@/lib/zukan/survey-history";
import type { DailyRecord } from "@/lib/zukan/daily";
import { pricedCardChoices, RANKS, rankOrder } from "@/lib/zukan/zukan";
import { packDisplayName, type ExpansionMark } from "@/lib/zukan/expansion";
import { sourceFields, sourceValueOf } from "@/lib/holding-source";
import { purchaseTitle } from "@/lib/finance";
import { buildUsageRecords, usageTotals } from "@/lib/usage-records";
import type { AppData, Lottery } from "@/types/domain";

describe("1. 状態ランク「不明」", () => {
  it("S〜D の後ろに「不明」。並びは最後（良し悪しが分からない）", () => {
    expect(RANKS).toEqual(["S", "A", "B", "C", "D", "不明"]);
    expect(rankOrder("不明")).toBeGreaterThan(rankOrder("D"));
  });
});

describe("2. 受取の実際の購入数量", () => {
  const lot = (items: { id: string; quantity: number; unit: "box" | "pack" | "set" | "piece" }[], multiMode: Lottery["multiMode"] = "single") => ({ items: items.map((i) => ({ ...i, productId: `p-${i.id}` })), multiMode });
  it("1BOX（数量1の商品が1つ）は入力を省略する。2BOX以上・20パック・複数商品は入力する", () => {
    expect(needsQuantityInput(receiveTargets(lot([{ id: "a", quantity: 1, unit: "box" }]), { itemResults: {} }))).toBe(false);
    expect(needsQuantityInput(receiveTargets(lot([{ id: "a", quantity: 2, unit: "box" }]), { itemResults: {} }))).toBe(true);
    expect(needsQuantityInput(receiveTargets(lot([{ id: "a", quantity: 20, unit: "pack" }]), { itemResults: {} }))).toBe(true);
    expect(needsQuantityInput(receiveTargets(lot([{ id: "a", quantity: 1, unit: "box" }, { id: "b", quantity: 1, unit: "box" }]), { itemResults: {} }))).toBe(true);
  });
  it("複数商品（商品ごとに当落）の抽選は、当選した商品だけが対象", () => {
    const t = receiveTargets(lot([{ id: "a", quantity: 1, unit: "box" }, { id: "b", quantity: 3, unit: "box" }], "all"), { itemResults: { a: "lost", b: "won" } });
    expect(t.map((x) => [x.itemId, x.max])).toEqual([["b", 3]]);
  });
  it("数量は 0〜購入できる数量。全て0は不可（辞退を使う）", () => {
    const t = receiveTargets(lot([{ id: "a", quantity: 20, unit: "pack" }]), { itemResults: {} });
    expect(quantityError(t, { a: 10 })).toBeNull();
    expect(quantityError(t, { a: 21 })).toMatch(/0〜20/);
    expect(quantityError(t, { a: 0 })).toMatch(/辞退/);
  });
});

describe("3. 当選の辞退", () => {
  it("辞退は手続きの完了扱い（当選タブ・通知の対象外）。表示は「辞退」", () => {
    expect(isAwardClosed("declined")).toBe(true);
    expect(isAwardClosed("purchased")).toBe(true);
    expect(isAwardClosed("procedure_done")).toBe(false);
    const p = wonProgress({ items: [] } as unknown as Lottery, { fulfillment: "declined" }, new Date());
    expect(p).toMatchObject({ stage: "done", label: "辞退", swipeable: false });
  });
});

describe("5. コレクションの購入元（系列＋店舗）", () => {
  const m = { chains: [{ id: "c1", name: "ドラゴンスター" }], stores: [{ id: "s1", name: "秋葉原店", chainId: "c1" }] };
  it("マスターの系列・店舗は ID と表示名「系列 店舗」で保存する", () => {
    expect(sourceFields({ chain: { id: "c1", name: "ドラゴンスター" }, store: { id: "s1", name: "秋葉原店" } })).toEqual({ chainId: "c1", storeId: "s1", source: "ドラゴンスター 秋葉原店" });
    expect(sourceValueOf({ source: "ドラゴンスター 秋葉原店", chainId: "c1", storeId: "s1" }, m)).toEqual({ chain: { id: "c1", name: "ドラゴンスター" }, store: { id: "s1", name: "秋葉原店" } });
  });
  it("旧データ（自由記述だけ）は元の文字を残す（保存し直しても同じ文字）", () => {
    const v = sourceValueOf({ source: "LUHB" }, m);
    expect(v).toEqual({ chain: { id: null, name: "LUHB" }, store: { id: null, name: "" } });
    expect(sourceFields(v)).toEqual({ chainId: null, storeId: null, source: "LUHB" });
  });
});

describe("8. 151図鑑の入力補助（既存の相場調査記録のカードの種類）", () => {
  it("同じ種類は1つにまとめ、3項目とも空の記録は数えない。新しい順", () => {
    const c = pricedCardChoices([
      { setName: "151", cardNumber: "SV2a", rarity: "AR", createdAt: "2026-11-01" },
      { setName: "151", cardNumber: "sv2a", rarity: "AR", createdAt: "2026-11-03" },
      { setName: "", cardNumber: "", rarity: "", createdAt: "2026-11-04" },
      { setName: "151", cardNumber: "SV2a", rarity: "SAR", createdAt: "2026-11-02" },
    ]);
    expect(c.map((x) => [x.cardNumber, x.rarity, x.count])).toEqual([
      ["sv2a", "AR", 2],
      ["SV2a", "SAR", 1],
    ]);
  });
});

describe("9. 収録パックの正式名称", () => {
  const masters: ExpansionMark[] = [{ mark: "SV8", productName: "拡張パック 超電ブレイカー", setName: "超電ブレイカー", series: "SV", kind: "expansion", active: true }];
  it("商品コードからマスターの正式名称が一つに決まるときは正式名称。マスターに無い・食い違うときは入力のまま", () => {
    expect(packDisplayName(masters, "SV8", "")).toBe("拡張パック 超電ブレイカー");
    expect(packDisplayName(masters, "SV8", "超電ブレイカー")).toBe("拡張パック 超電ブレイカー");
    expect(packDisplayName(masters, "SV8", "別の商品")).toBe("別の商品");
    expect(packDisplayName(masters, "100/106", "自由入力のパック")).toBe("自由入力のパック");
  });
});

describe("10・11. シングルカードの表示と集約", () => {
  const data = {
    products: [],
    productSetItems: [],
    boxOpenings: [],
    openingRecords: [],
    purchases: [
      { id: "p1", category: "single_card", purchasedOn: { precision: "date", date: "2026-11-01" }, storeId: null, items: [{ id: "i1", productId: null, productLabel: "ピカチュウ SAR", quantity: 2, unit: "piece", amountPaid: 4000 }, { id: "i2", productId: null, productLabel: "リザードン", quantity: 1, unit: "piece", amountPaid: 3000 }] },
      { id: "p2", category: "single_card", purchasedOn: { precision: "date", date: "2026-11-02" }, storeId: null, items: [{ id: "i3", productId: null, productLabel: "シングルカード", quantity: 1, unit: "piece", amountPaid: null }] },
    ],
  } as unknown as AppData;
  it("収支の一覧は「シングルカード N枚」（N=明細の枚数の合計）", () => {
    expect(purchaseTitle(data, data.purchases[0])).toBe("シングルカード 3枚");
  });
  it("購入記録の商品別累計は「シングルカード」1行に、合計枚数・合計金額でまとめる。個別の名称は補足に残す", () => {
    const recs = buildUsageRecords(data);
    expect(recs.every((r) => r.label === "シングルカード")).toBe(true);
    expect(recs.map((r) => r.detail).filter(Boolean).sort()).toEqual(["ピカチュウ SAR", "リザードン"]);
    const t = usageTotals(recs);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ label: "シングルカード", singleQty: 4, amount: 7000, amountUnknown: 1, single: true });
  });
});

describe("13. 系列・店舗別の調査履歴", () => {
  let n = 0;
  const rec = (o: Partial<DailyRecord>): DailyRecord => ({ source: "market", id: `r${++n}`, cardName: "ピカチュウ", setName: "151", cardNumber: "SV2a", rarity: "AR", chainName: "ドラスタ", storeName: "秋葉原", condition: "A", priceYen: 1000, note: "", createdAt: `2026-11-0${n}T00:00:00Z`, surveyedOn: "2026-11-01", ...o });
  const records = [
    rec({ surveyedOn: "2026-11-01", priceYen: 1200 }),
    rec({ surveyedOn: "2026-11-10", priceYen: 1000, lastConfirmedOn: "2026-11-20" }),
    rec({ source: "zukan", surveyedOn: "2026-11-10", priceYen: 1000 }), // 同じ調査の二重入力（別の記録元）
    rec({ condition: "B", surveyedOn: "2026-11-05", priceYen: 800, soldOut: true }),
    rec({ storeName: "新宿", surveyedOn: "2026-11-15", priceYen: 1500, cardName: "リザードン", cardNumber: "SV3", rarity: "SR" }),
    rec({ chainName: "別系列", storeName: "梅田", surveyedOn: "2026-11-02" }),
  ];
  it("候補は調査記録のある系列・店舗だけ（最近の順）。文字で絞り込める", () => {
    const opts = surveyStores(records);
    expect(opts.map((c) => c.chainName)).toEqual(["ドラスタ", "別系列"]);
    expect(opts[0].stores.map((s) => s.storeName)).toEqual(["秋葉原", "新宿"]);
    expect(filterSurveyStores(opts, "しんじゅく").length).toBe(0);
    expect(filterSurveyStores(opts, "新宿").map((c) => c.stores.map((s) => s.storeName))).toEqual([["新宿"]]);
    expect(filterSurveyStores(opts, "別").map((c) => c.chainName)).toEqual(["別系列"]);
  });
  it("店舗を選ぶと、カード×状態ランクごとの行。最新・前回（二重入力は数えない）・変動・最終調査日（再確認を含む）・完売", () => {
    const rows = surveyHistory(records, { chainKey: "ドラスタ", storeKey: "秋葉原" });
    expect(rows).toHaveLength(2); // 状態 A と B は別の行
    const a = rows.find((r) => r.condition === "A")!;
    expect(a).toMatchObject({ latestPrice: 1000, previousPrice: 1200, diff: -200, lastOn: "2026-11-20", soldOut: false });
    expect(rows.find((r) => r.condition === "B")).toMatchObject({ latestPrice: 800, previousPrice: null, soldOut: true });
  });
  it("系列全体も表示でき、最終調査日・価格・状態ランクで並べ替えられる", () => {
    const rows = surveyHistory(records, { chainKey: "ドラスタ", storeKey: null });
    expect(rows).toHaveLength(3);
    expect(sortHistory(rows, "date").map((r) => r.lastOn)).toEqual(["2026-11-20", "2026-11-15", "2026-11-05"]);
    expect(sortHistory(rows, "price").map((r) => r.latestPrice)).toEqual([800, 1000, 1500]);
    expect(sortHistory(rows, "rank").map((r) => r.condition)).toEqual(["A", "A", "B"]);
  });
});
