import type { Application, ItemUnit, Lottery } from "@/types/domain";

/**
 * 受取記録の実際の購入数量（2026-12・純関数）。
 *  - 1BOX（数量1の商品が1つ）の抽選: 入力を省略し、そのまま1BOXとして記録する。
 *  - 2BOX以上・パック単位（数量2以上）・複数商品の抽選: 実際に購入した数量を商品ごとに入力する（初期値は購入できる数量＝抽選の数量）。
 *  - 記録するのは購入できる数量ではなく実際に購入した数量。購入記録・収支（定価の仮入力の金額も）は実際の数量で作る。
 *  - 0 はその商品を購入しなかった（明細を作らない）。全商品が 0 は不可（受け取らない当選は「辞退」を使う）。
 * 対象の商品: 単一商品の抽選=全商品／複数商品の抽選=その応募で当選した商品だけ（DB 関数 mark_purchased と同じ基準）。
 */
export interface ReceiveTarget {
  itemId: string;
  productId: string;
  unit: ItemUnit;
  /** 購入できる数量（抽選の数量）。入力の上限 */
  max: number;
}

export function receiveTargets(l: Pick<Lottery, "items" | "multiMode">, app: Pick<Application, "itemResults">): ReceiveTarget[] {
  return l.items
    .filter((i): i is typeof i & { id: string } => !!i.id && (l.multiMode === "single" || app.itemResults?.[i.id] === "won"))
    .map((i) => ({ itemId: i.id, productId: i.productId, unit: i.unit, max: i.quantity }));
}

/** 数量の入力が要るか（1BOXなど、選びようのない抽選では入力を省略する） */
export function needsQuantityInput(t: readonly ReceiveTarget[]): boolean {
  return t.length > 1 || t.some((x) => x.max > 1);
}

/** 入力の検証。問題が無ければ null */
export function quantityError(t: readonly ReceiveTarget[], q: Readonly<Record<string, number>>): string | null {
  for (const x of t) {
    const v = q[x.itemId] ?? x.max;
    if (!Number.isInteger(v) || v < 0 || v > x.max) return `数量は0〜${x.max}の整数で入力してください`;
  }
  if (t.reduce((n, x) => n + (q[x.itemId] ?? x.max), 0) <= 0) return "購入した数量が0です。受け取らない場合は「辞退」を使ってください";
  return null;
}
