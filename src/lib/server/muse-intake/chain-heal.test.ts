import { describe, expect, it } from "vitest";
import { planChainHeal, rekeyDedupe, type HealChain, type HealStore } from "./chain-heal";

const chains: HealChain[] = [
  { id: "cu", brandGroup: "合成ブランド", operationKind: "unconfirmed", archived: false },
  { id: "cd", brandGroup: "合成ブランド", operationKind: "direct", archived: false },
  { id: "co", brandGroup: "合成ブランド", operationKind: "other", archived: false },
];
const st = (id: string, chainId: string, name: string, archived = false): HealStore => ({ id, chainId, name, archived });

describe("登録済み抽選の系列の自己修復（合成データ）", () => {
  it("A: 店舗の系列と抽選の系列が食い違うときは店舗の系列へ（京都店が所属未確認になっている場合）", () => {
    expect(planChainHeal({ chainId: "cu", storeId: "s1" }, st("s1", "cd", "京都店"), chains, [])).toEqual({ kind: "chain_only", chainId: "cd" });
  });
  it("B: 所属未確認の系列の店舗は、確認済み系列の同名店が1つだけなら移す", () => {
    const plan = planChainHeal({ chainId: "cu", storeId: "s0" }, st("s0", "cu", "京都店"), chains, [st("s1", "cd", "京都店")]);
    expect(plan).toEqual({ kind: "move_store", chainId: "cd", storeId: "s1", fromStoreId: "s0" });
  });
  it("B: 同名店が複数の系列にあるときは推測しない", () => {
    expect(planChainHeal({ chainId: "cu", storeId: "s0" }, st("s0", "cu", "京都店"), chains, [st("s1", "cd", "京都店"), st("s2", "co", "京都店")]).kind).toBe("none");
  });
  it("B: 先頭のブランド名の有無が違っても同じ店舗として移す（カードボックス京都店 ⇔ 京都店）", () => {
    const named: HealChain[] = chains.map((c) => ({ ...c, name: c.id === "cu" ? "合成ブランド所属未確認" : "合成ブランド" }));
    const plan = planChainHeal({ chainId: "cu", storeId: "s0" }, st("s0", "cu", "合成ブランド京都店"), named, [st("s1", "cd", "京都店"), st("s9", "cd", "大阪店")]);
    expect(plan).toEqual({ kind: "move_store", chainId: "cd", storeId: "s1", fromStoreId: "s0" });
  });
  it("B2: 直営の一覧に無い店舗は「その他」系列へ（店舗マスター自体を移す）", () => {
    const plan = planChainHeal({ chainId: "cu", storeId: "s0" }, st("s0", "cu", "京都店"), chains, [st("s9", "cd", "大阪店")]);
    expect(plan).toEqual({ kind: "reparent_store", chainId: "co", storeId: "s0" });
  });
  it("B2: 直営の店舗が1つも登録されていないときは推測しない", () => {
    expect(planChainHeal({ chainId: "cu", storeId: "s0" }, st("s0", "cu", "京都店"), chains, []).kind).toBe("none");
  });
  it("確認済み系列の抽選・店舗なし・アーカイブ済み店舗は変えない", () => {
    expect(planChainHeal({ chainId: "cd", storeId: "s1" }, st("s1", "cd", "京都店"), chains, [])).toEqual({ kind: "none" });
    expect(planChainHeal({ chainId: "cu", storeId: null }, null, chains, [])).toEqual({ kind: "none" });
    expect(planChainHeal({ chainId: "cu", storeId: "s1" }, st("s1", "cd", "京都店", true), chains, [])).toEqual({ kind: "none" });
  });
  it("登録キーの系列・店舗を差し替える", () => {
    expect(rekeyDedupe("cu|s0|p1|2099-01-20", "cd", "s1")).toBe("cd|s1|p1|2099-01-20");
    expect(rekeyDedupe("cu|s0|p1|2099-01-20", "cd", null)).toBe("cd|s0|p1|2099-01-20");
    expect(rekeyDedupe("不明な形式", "cd", "s1")).toBe("不明な形式");
  });
});
