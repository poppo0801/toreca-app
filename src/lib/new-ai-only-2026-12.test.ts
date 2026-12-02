/**
 * 新方式の単独運用（2026-12）の単体テスト: 一次判定の検証（引用の実在・日付の形式）・全項目の対象外・深さごとの資源・深くする項目・一覧の再解析の条件
 */
import { describe, expect, it } from "vitest";
import { allItemsOut, quoteIn, renderTriageInput, verifyTriage, type TriageInput } from "@/lib/judgment/xsource/triage";
import { itemsToEscalate, nextEffort } from "@/lib/server/shadow/triage-job";
import { depthPlan, shadowProposalLimits } from "@/lib/server/shadow/proposal-job";
import { listReopen } from "@/lib/collector/queue";
import { queueDecision } from "@/lib/server/shadow/priority";

const input = (over: Partial<TriageInput> = {}): TriageInput => ({
  text: "【抽選結果】ポケモンカード 拡張パックの当選者の発表です。\n当選された方にはメールでご連絡しました。",
  notes: [],
  linked: [],
  items: [],
  basisAt: "2026-12-02T00:00:00Z",
  context: [],
  existing: [],
  ...over,
});
const raw = (over: Record<string, unknown> = {}) => ({ scope: "in_scope", reason: "", quote: "", effort: "standard", effort_why: "", deadline: null, likely_duplicate: false, items: [], ...over });

describe("一次判定の検証（客観的な整合だけ）", () => {
  it("対象外は、引用が原文に実在するときだけ採用（全角半角・空白の差は無視）", () => {
    expect(verifyTriage(raw({ scope: "out_of_scope", quote: "当選者の 発表です" }), input()).decision.scope).toBe("out_of_scope");
    const v = verifyTriage(raw({ scope: "out_of_scope", quote: "受付は終了しました" }), input());
    expect(v.decision.scope).toBe("unsure");
    expect(v.issues).toContain("quote_not_found");
    expect(quoteIn("ＰＯＫＥＭＯＮ", "pokemon")).toBe(true);
    expect(quoteIn("あ", "あいう")).toBe(false); // 1文字の引用は根拠にしない
  });
  it("リンク先の抜粋の引用も原文として扱う", () => {
    const i = input({ linked: [{ host: "shop.example", text: "受付は11月29日で終了しました" }] });
    expect(verifyTriage(raw({ scope: "out_of_scope", quote: "11月29日で終了" }), i).decision.scope).toBe("out_of_scope");
  });
  it("深さ・締切・項目の形式を確かめる（意味は上書きしない）", () => {
    const v = verifyTriage(raw({ effort: "maximum", deadline: "12/20" }), input());
    expect(v.decision.effort).toBe("standard");
    expect(v.decision.deadline).toBeNull();
    expect(v.issues).toEqual(expect.arrayContaining(["effort_invalid", "deadline_invalid"]));
    expect(verifyTriage(raw({ effort: "quick", deadline: "2026-12-20" }), input()).decision).toMatchObject({ effort: "quick", deadline: "2026-12-20" });
  });
  it("まとめ投稿の項目: その項目の原文に引用があるときだけ対象外。存在しない項目番号・重複は無視", () => {
    const i = input({ text: "まとめ", items: [{ no: 1, label: "A店（大阪）", text: "ワンピースカード 抽選" }, { no: 2, label: "B店（兵庫）", text: "ポケモンカード 抽選 12/20まで" }] });
    const v = verifyTriage(raw({ items: [{ no: 1, scope: "out_of_scope", reason: "他のTCG", quote: "ワンピースカード" }, { no: 2, scope: "out_of_scope", reason: "?", quote: "ドラゴンボール" }, { no: 9, scope: "out_of_scope", reason: "", quote: "x" }, { no: 1, scope: "in_scope", reason: "", quote: "" }] }), i);
    expect(v.decision.items).toEqual([
      { no: 1, scope: "out_of_scope", reason: "他のTCG", quote: "ワンピースカード" },
      { no: 2, scope: "unsure", reason: "?", quote: "ドラゴンボール" },
    ]);
    expect(allItemsOut(v.decision, 2)).toBe(false);
    expect(allItemsOut({ items: [{ no: 1, scope: "out_of_scope", reason: "", quote: "" }, { no: 2, scope: "out_of_scope", reason: "", quote: "" }] }, 2)).toBe(true);
    expect(allItemsOut({ items: [] }, 0)).toBe(false);
  });
  it("入力の表示に、基準時刻・本文・項目・登録済みの抽選が入る（本文はデータ）", () => {
    const s = renderTriageInput(input({ items: [{ no: 1, label: "A店", text: "抽選" }], existing: ["- 系列A 店B／商品／受付 ?〜2026-12-20"] }));
    expect(s).toContain("評価の基準時刻");
    expect(s).toContain("項目1［A店］: 抽選");
    expect(s).toContain("系列A 店B");
  });
});

describe("深さごとの資源と、深くして調べ直す項目", () => {
  const base = shadowProposalLimits(true);
  it("quick は思考・検索・画像なしの短い調査、standard は検索なし、deep は従来の全て", () => {
    expect(depthPlan("quick", base)).toMatchObject({ think: false, search: false, vision: false, upper: false, limits: { maxTurns: 2, maxFetches: 2, maxSearches: 0 } });
    expect(depthPlan("standard", base)).toMatchObject({ think: true, search: false, vision: true, limits: { maxTurns: 5, maxFetches: 5, maxSearches: 0 } });
    expect(depthPlan("deep", base)).toMatchObject({ think: true, search: true, vision: true, upper: true, limits: base });
  });
  it("quick は確定しなかった項目すべて、standard は資源の上限で打ち切られた項目だけを深くする。deep は上げない", () => {
    const recs = [
      { itemNo: 1, decision: "register", verified: true, endReason: "sufficient" },
      { itemNo: 2, decision: "tentative", verified: true, endReason: "sufficient" },
      { itemNo: 3, decision: "tentative", verified: true, endReason: "limit_turns" },
      { itemNo: 4, decision: "exclude", verified: false, endReason: "sufficient" },
      { itemNo: 5, decision: "exclude", verified: true, endReason: "limit_turns" },
    ];
    expect(itemsToEscalate("quick", recs)).toEqual([2, 3, 4]);
    expect(itemsToEscalate("standard", recs)).toEqual([3, 4]);
    expect(itemsToEscalate("deep", recs)).toEqual([]);
    expect(nextEffort("quick")).toBe("standard");
    expect(nextEffort("standard")).toBe("deep");
  });
});

describe("一覧の再解析の条件（同じ情報を直後に再解析しない）", () => {
  const b = { live: false, skipped: true, analyzed: true, prescreened: false, oldDue: "2026-12-20T23:59:00+09:00", newDue: "2026-12-20T23:59:00+09:00" };
  it("AIで判断済み・一括整理の除外は、表記ゆれでは再解析しない。締切が変わったら再解析する", () => {
    expect(listReopen(b)).toBe(false);
    expect(listReopen({ ...b, newDue: "2026-12-25T23:59:00+09:00" })).toBe(true);
    expect(listReopen({ ...b, newDue: null })).toBe(false);
  });
  it("AIで判断していない（一覧の表示だけで事前に除外した）ものは、事前の除外に当たらなくなったら再解析する（従来どおり）", () => {
    expect(listReopen({ ...b, analyzed: false })).toBe(true);
    expect(listReopen({ ...b, analyzed: false, prescreened: true })).toBe(false);
  });
  it("確認待ち・登録済みは締切が変わったときだけ（従来どおり）", () => {
    expect(listReopen({ ...b, live: true, skipped: false })).toBe(false);
    expect(listReopen({ ...b, live: true, skipped: false, newDue: "2026-12-21T23:59:00+09:00" })).toBe(true);
  });
});

describe("待ち行列の順番: 一次判定の締切で優先する", () => {
  it("締切が3日以内なら最優先、締切が過ぎて新AIで完了済みなら閉じる", () => {
    const now = new Date("2026-12-02T12:00:00+09:00");
    expect(queueDecision({ status: "pending", deadline: "2026-12-04", evaluatedBefore: false }, now)).toEqual({ action: "keep", tier: 0 });
    expect(queueDecision({ status: "excluded", deadline: "2026-11-30", evaluatedBefore: true, completedByNewAi: true, newAiDeadline: "2026-11-30" }, now)).toEqual({ action: "skip", reason: "deadline_passed" });
  });
});
