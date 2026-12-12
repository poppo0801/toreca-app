import { createMockData } from "@/data/mock";
import type { AppData, FlexibleDate, Lottery } from "@/types/domain";

export const LOTTERY_GROUP_PREVIEW_NOW = new Date("2026-12-11T10:33:00Z");
const jst = (at: string): FlexibleDate => ({ precision: "date_time", at: new Date(at + "+09:00").toISOString() });

/** Synthetic comparison using the two stores and application dates in the supplied example. Never reads production data. */
export function createLotteryGroupPreview({ matching = false }: { matching?: boolean } = {}): AppData {
  const data = createMockData(LOTTERY_GROUP_PREVIEW_NOW);
  const first: Lottery = {
    ...data.lotteries[0], id: "preview-myodani", chainId: "preview-furuichi", storeId: "preview-store-myodani",
    groupId: "preview-old-group", campaignId: undefined, items: [{ productId: "preview-30th", quantity: 1, unit: "box" }],
    applyStart: jst("2026-12-07T10:00:00"), applyDeadline: jst("2026-12-11T22:00:00"),
    resultDate: { precision: "unknown" }, procedureStart: { precision: "unknown" }, procedureDeadline: { precision: "unknown" },
    conditionsText: "本人確認書類を提示", verificationText: "", announcementUrl: undefined, sourceUrls: [],
  };
  const second: Lottery = {
    ...first, id: "preview-katsuragawa", storeId: "preview-store-katsuragawa",
    ...(matching ? {} : { applyStart: jst("2026-12-10T08:45:00"), applyDeadline: jst("2026-12-13T21:00:00") }),
  };
  const imageProduct = data.products.find((p) => p.officialName.includes("30th")) ?? data.products[0];
  return {
    ...data, applications: [], lotteries: [first, second],
    chains: [{ ...data.chains[0], id: first.chainId, name: "ふるいち", aliases: [] }],
    products: [{ ...imageProduct, id: "preview-30th", officialName: "30th CELEBRATION", aliases: [], images: undefined }],
    stores: [
      { ...data.stores[0], chainId: first.chainId, id: first.storeId!, name: "名谷店", prefecture: "兵庫県", aliases: [], address: null, lat: null, lng: null },
      { ...data.stores[0], chainId: first.chainId, id: second.storeId!, name: "イオンモール京都桂川店", prefecture: "京都府", aliases: [], address: null, lat: null, lng: null },
    ],
    lotteryGroups: [{ id: first.groupId!, chainId: first.chainId, origin: "manual", title: "", basis: {} }],
    management: data.management.map((f, i) => i < 2 ? { ...f, lotteryId: i === 0 ? first.id : second.id } : f).slice(0, 2),
  };
}
