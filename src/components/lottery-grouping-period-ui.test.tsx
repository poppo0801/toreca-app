import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { createLotteryGroupPreview, LOTTERY_GROUP_PREVIEW_NOW } from "@/data/lottery-group-preview";

const state = vi.hoisted(() => ({ data: null as ReturnType<typeof createLotteryGroupPreview> | null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/lotteries", useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/components/app-provider", () => ({
  useApp: () => ({
    data: state.data, now: LOTTERY_GROUP_PREVIEW_NOW, profile: state.data!.profiles[0], settings: {}, actions: {}, persistent: false, saveSettings: async () => {},
  }),
}));
vi.mock("@/components/ai-jobs-provider", () => ({ useAiJobs: () => ({ unseen: 0 }) }));
vi.mock("@/app/(app)/lotteries/candidates/count-action", () => ({ reviewCandidateCountAction: async () => 0 }));

import { LotteryBoard } from "@/components/lottery-board";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("抽選管理の一覧", () => {
  it("添付と同じ2店は個別表示、条件・応募期間を一致させると親カードへ戻る", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    state.data = createLotteryGroupPreview();
    try {
      await act(async () => root.render(<LotteryBoard />));
      const list = host.querySelector('[aria-label="抽選一覧"]')!;
      expect(list.querySelectorAll('[data-testid="lottery-card"]')).toHaveLength(2);
      expect(list.textContent).toContain("名谷店");
      expect(list.textContent).toContain("イオンモール京都桂川店");
      expect(list.textContent).not.toContain("応募期間は店舗により異なる");
      expect([...list.querySelectorAll('[aria-label^="応募締切 "]')].map((e) => e.getAttribute("aria-label"))).toEqual(
        expect.arrayContaining([expect.stringContaining("12/11"), expect.stringContaining("12/13")])
      );
      state.data = createLotteryGroupPreview({ matching: true });
      await act(async () => root.render(<LotteryBoard />));
      expect(list.querySelectorAll('[data-testid="lottery-card"]')).toHaveLength(0);
      expect(list.textContent).toContain("複数店舗");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
