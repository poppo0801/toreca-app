import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MarketDailyPage, MarketHistoryPage, MarketMemoPage } from "@/components/zukan-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/data-source", () => ({ IS_SUPABASE_MODE: true }));
vi.mock("@/app/(app)/market-memo/master-actions", () => ({ loadIncompleteAction: async () => ({ ok: true, cards: [] }) }));
vi.mock("@/components/market-daily-view", () => ({ MarketDailyView: () => <div /> }));
vi.mock("@/components/market-memo-view", () => ({ MarketMemoView: () => <div><button type="button">カード</button><input /></div> }));
vi.mock("@/components/survey-history-view", () => ({ SurveyHistoryView: () => <div /> }));
vi.mock("@/components/zukan-view", () => ({ ZukanView: () => <div /> }));

function touch(target: Element, direction: number, x = 180, dy = 0) {
  for (const [type, delta] of [["touchstart", 0], ["touchend", direction]] as const) {
    const e = new Event(type, { bubbles: true });
    const point = { clientX: x + delta, clientY: 180 + (type === "touchend" ? dy : 0) };
    Object.defineProperty(e, "touches", { value: type === "touchstart" ? [point] : [] });
    Object.defineProperty(e, "changedTouches", { value: [point] });
    target.dispatchEvent(e);
  }
}

it("相場調査メモで左→調査履歴、右→本日の調査結果。各ページから逆スワイプで戻る。縦・端・入力中は誤発火しない", async () => {
  const initialMatchMedia = window.matchMedia;
  window.matchMedia = (media) => Object.assign(new EventTarget(), { matches: true, media, onchange: null, addListener: () => undefined, removeListener: () => undefined });
  const holder = document.body.appendChild(document.createElement("main"));
  const root = createRoot(holder);
  try {
    await act(async () => root.render(createElement(MarketMemoPage)));
    touch(holder.querySelector("button")!, -130);
    touch(holder, 130);
    touch(holder, 30, 180, 160);
    touch(holder, 130, 8);
    touch(holder.querySelector("input")!, -130);
    expect(push.mock.calls).toEqual([["/market-memo/history"], ["/market-memo/daily"]]);
    await act(async () => root.render(createElement(MarketHistoryPage)));
    touch(holder, 130);
    await act(async () => root.render(createElement(MarketDailyPage)));
    touch(holder, -130);
    expect(push.mock.calls.slice(2)).toEqual([["/market-memo"], ["/market-memo"]]);
  } finally {
    act(() => root.unmount());
    holder.remove();
    window.matchMedia = initialMatchMedia;
  }
});
