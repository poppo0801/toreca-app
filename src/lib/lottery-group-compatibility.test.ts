import { describe, expect, it } from "vitest";
import { createLotteryGroupPreview } from "@/data/lottery-group-preview";
import { buildListRows, canGroupLotteries, suggestGroupMates } from "@/lib/lottery-group";
import type { Lottery } from "@/types/domain";

describe("同じ応募期間・条件の店舗だけをグループ化", () => {
  const same = () => createLotteryGroupPreview({ matching: true }).lotteries;
  it("同じ時刻は JST/UTC 表記が違っても一致、店舗専用URLは許容", () => {
    const [a, b] = same();
    const c = { ...b, applyStart: { precision: "date_time", at: "2026-12-07T10:00:00+09:00" }, sourceUrls: ["https://example.invalid/shop-2"] } satisfies Lottery;
    expect(canGroupLotteries([a, c])).toBe(true);
    expect(suggestGroupMates(a, [{ ...c, groupId: undefined }])).toHaveLength(1);
  });
  it.each([
    ["応募開始", { applyStart: { precision: "unknown" } }],
    ["応募締切の時刻", { applyDeadline: { precision: "date_only", date: "2026-12-11" } }],
    ["当選発表", { resultDate: { precision: "date_only", date: "2026-12-14" } }],
    ["購入締切", { procedureDeadline: { precision: "date_only", date: "2026-12-16" } }],
    ["応募条件", { conditionsText: "会員の購入履歴が必要" }],
  ] as [string, Partial<Lottery>][])("%s が違う場合は別々に扱う", (_label, patch) => {
    const [a, b] = same();
    expect(canGroupLotteries([a, { ...b, ...patch }])).toBe(false);
  });
  it("別タブで隠れた店舗の日程が違う場合も、不整合な保存グループとして個別表示", () => {
    const d = createLotteryGroupPreview({ matching: true });
    const third: Lottery = { ...d.lotteries[0], id: "hidden", storeId: "third", applyDeadline: { precision: "date_only", date: "2026-12-17" } };
    const snapshot = JSON.stringify(d.lotteries);
    const rows = buildListRows(d.lotteries, { ...d, lotteries: [...d.lotteries, third] });
    expect(rows.map((r) => r.kind)).toEqual(["single", "single"]);
    expect(JSON.stringify(d.lotteries)).toBe(snapshot);
  });
});
