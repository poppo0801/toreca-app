import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MuseHeldCard, museBadges, museDate, musePeriodLine, museTitle } from "@/components/muse-held-card";
import type { MuseHeldRow } from "@/lib/server/muse-intake/resolve";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/components/app-provider", () => ({ useApp: () => ({ profile: { id: "p1", isAdmin: true } }) }));
vi.mock("@/app/(app)/lotteries/candidates/muse-actions", () => ({ loadMuseDetailAction: vi.fn(), resolveMuseAction: vi.fn() }));

// 合成データのみ
const row = (o: Partial<MuseHeldRow> = {}): MuseHeldRow => ({
  proposalId: "pr1", candidateId: "c1", key: "k", version: 1, decision: "tentative", verified: true,
  heldReasons: ["srv_master_ambiguous:chain"], itemLabel: "テスト商品", judgedAt: "2026-12-25T00:00:00Z", lotteryId: null, doneAction: null,
  brief: { chain: "テスト系列", store: "テスト京都店", product: "テスト商品BOX", applyStart: "2026-12-26", deadline: "2026-12-28 23:59", resultAt: null },
  ...o,
});

describe("Muse保留カード（通常の候補と同じ形式）", () => {
  let host: HTMLDivElement | null = null;
  afterEach(() => host?.remove());

  it("店舗・商品・応募期間・発表・不足バッジ・保留理由を通常カードと同じ表示で出し、タップで開く", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    const onOpen = vi.fn();
    act(() => createRoot(host!).render(createElement("ul", null, createElement(MuseHeldCard, { row: row(), onOpen }))));
    const card = host.querySelector('[data-testid="candidate-card"]')!;
    expect(card.textContent).toContain("テスト系列 テスト京都店");
    expect(card.textContent).toContain("テスト商品BOX");
    expect(card.textContent).toContain("応募 12/26〜12/28 23:59 ・ 発表 未確認");
    expect(card.querySelector('[data-testid="candidate-reason"]')!.textContent).toBe("保留：srv_master_ambiguous:chain");
    expect(card.querySelector('[data-testid="candidate-badges"]')!.textContent).toBe("当選発表日");
    act(() => (card.querySelector('[data-testid="candidate-open"]') as HTMLButtonElement).click());
    act(() => (card.querySelector('[data-testid="candidate-review"]') as HTMLButtonElement).click());
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("表示用の整形: 日付・タイトル・不足バッジ", () => {
    expect(museDate("2026-01-05 09:30")).toBe("1/5 09:30");
    expect(museDate(null)).toBe("未確認");
    expect(musePeriodLine(row().brief)).toContain("〜12/28 23:59");
    expect(museTitle(row({ brief: { chain: null, store: null, product: null, applyStart: null, deadline: null, resultAt: null } }))).toBe("テスト商品");
    expect(museBadges({ chain: null, store: null, product: null, applyStart: null, deadline: null, resultAt: null })).toEqual(["商品不明", "応募締切", "店舗不明", "系列不明", "当選発表日"]);
  });
});
