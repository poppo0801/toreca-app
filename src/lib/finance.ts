import { jstDateString } from "@/lib/datetime";
import { categoryOf, isCardPurchase } from "@/lib/expense-category";
import type { AppData, FlexibleDate, ItemUnit, Product, PurchaseUnit, Purchase, Sale } from "@/types/domain";

/**
 * 収支管理の集計（純関数）。支出は購入記録(purchases)、収入は売却記録(sales)から導出し、
 * 購入実績と収支明細は同じ取引データを参照するため二重計上しない。
 * 金額が未入力(null)の購入は 0円とみなさず「金額未入力」として件数を別に数える。
 */

export type LedgerFilter = "all" | "expense" | "income";

/** 期間の指定: 年月（YYYY-MM）または全期間 */
export const ALL_PERIOD = "all";
const inPeriod = (date: string | null, ym: string) => (ym === ALL_PERIOD ? true : !!date && ymOf(date) === ym);

export interface LedgerEntry {
  kind: "expense" | "income";
  id: string;
  /** JST の YYYY-MM-DD。日付不明は null */
  date: string | null;
  title: string;
  sub: string;
  /** 金額。未入力の支出は null */
  amount: number | null;
  sellerProfileId?: string;
  /** 支出の品目区分（収入は未設定） */
  category?: string;
}

export function flexToJstDate(v: FlexibleDate): string | null {
  if (v.precision === "date_only") return v.date;
  if (v.precision === "date_time") return jstDateString(new Date(v.at));
  return null;
}

export function ymOf(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export const UNIT_LABEL: Record<PurchaseUnit, string> = { box: "BOX", pack: "パック", set: "セット", piece: "個" };

/** 数量の単位表記。シングルカードは「枚」（保存の単位は個） */
export const unitLabelFor = (unit: PurchaseUnit, category?: string | null): string => (category === "single_card" ? "枚" : UNIT_LABEL[unit]);

/** 購入の合計金額。未入力の明細は合計に含めず件数を返す。 */
export function purchaseTotal(p: Pick<Purchase, "items">): { total: number; unknown: number } {
  let total = 0;
  let unknown = 0;
  for (const i of p.items) {
    if (i.amountPaid === null) unknown++;
    else total += i.amountPaid;
  }
  return { total, unknown };
}

/** 収支の一覧・詳細に出す商品名はマスターの正式名称（略称・別名には置き換えない）。マスターに無い商品は入力された名称 */
export function productFullName(data: AppData, productId: string | null, label?: string | null): string {
  const p = productId ? data.products.find((x) => x.id === productId) : undefined;
  return p?.officialName ?? label ?? "商品未登録";
}

export function productName(data: AppData, productId: string | null, label?: string | null): string {
  const p = productId ? data.products.find((x) => x.id === productId) : undefined;
  return p?.aliases[0] ?? p?.officialName ?? label ?? "商品未登録";
}

export function purchaseTitle(data: AppData, p: Purchase): string {
  const first = p.items[0];
  if (!first) return "購入";
  // シングルカード（2026-12）: 一覧では個別のカード名を出さず「シングルカード N枚」（N=明細の枚数の合計）。カード名などは詳細で確認する
  if (p.category === "single_card") return `シングルカード ${p.items.reduce((n, i) => n + i.quantity, 0)}枚`;
  const name = productFullName(data, first.productId, first.productLabel);
  const more = p.items.length > 1 ? ` ほか${p.items.length - 1}件` : "";
  // 経費は数量・単位を出さない（金額中心）
  if (!categoryOf(p.category).quantity) return `${name}${more}`;
  return `${name} ${first.quantity}${unitLabelFor(first.unit, p.category)}${more}`;
}

export function purchaseStoreName(data: AppData, p: Purchase): string {
  const store = p.storeId ? data.stores.find((s) => s.id === p.storeId) : undefined;
  if (store) return `${data.chains.find((c) => c.id === store.chainId)?.name ?? ""} ${store.name}`.trim();
  // 店舗なし・未登録の店舗名: 系列があれば系列名を添える（Stage 6N）
  const chain = p.chainId ? data.chains.find((c) => c.id === p.chainId)?.name : undefined;
  if (chain) return [chain, p.storeLabel].filter(Boolean).join(" ");
  return p.storeLabel ?? "店舗未設定";
}

export function ledgerEntries(data: AppData, ym: string, filter: LedgerFilter, sellerId: string | "all" = "all", category: string | "all" = "all"): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  if (filter !== "income") {
    for (const p of data.purchases) {
      const date = flexToJstDate(p.purchasedOn);
      if (!inPeriod(date, ym)) continue;
      if (category !== "all" && (p.category ?? "pokemon_card") !== category) continue;
      const { total, unknown } = purchaseTotal(p);
      out.push({
        category: p.category ?? "pokemon_card",
        kind: "expense",
        id: p.id,
        date,
        title: purchaseTitle(data, p),
        sub: purchaseStoreName(data, p),
        amount: unknown === p.items.length ? null : total,
      });
    }
  }
  // 品目で絞るときは支出だけ（収入には品目がない）
  if (filter !== "expense" && category === "all") {
    for (const s of data.sales) {
      if (!inPeriod(s.soldOn, ym)) continue;
      if (sellerId !== "all" && s.sellerProfileId !== sellerId) continue;
      out.push({
        kind: "income",
        id: s.id,
        date: s.soldOn,
        title: `${productFullName(data, s.productId, s.productLabel)} ${s.quantity}${UNIT_LABEL[s.unit]}`,
        sub: s.platform || "売却先未設定",
        amount: s.amount,
        sellerProfileId: s.sellerProfileId,
      });
    }
  }
  return out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.id.localeCompare(b.id));
}

export interface MonthSummary {
  expense: number;
  income: number;
  net: number;
  /** 金額が未入力の購入明細の数（支出に含まれない） */
  expenseUnknown: number;
  /** 品目別の支出（合計 expense と一致する） */
  byCategory: { category: string; label: string; amount: number }[];
}

export function monthSummary(data: AppData, ym: string): MonthSummary {
  let expense = 0;
  let expenseUnknown = 0;
  const cats = new Map<string, number>();
  for (const p of data.purchases) {
    const date = flexToJstDate(p.purchasedOn);
    if (!inPeriod(date, ym)) continue;
    const t = purchaseTotal(p);
    expense += t.total;
    expenseUnknown += t.unknown;
    const c = p.category ?? "pokemon_card";
    cats.set(c, (cats.get(c) ?? 0) + t.total);
  }
  const byCategory = [...cats.entries()].map(([category, amount]) => ({ category, label: categoryOf(category).label, amount }));
  const income = data.sales.filter((s) => inPeriod(s.soldOn, ym)).reduce((sum, s) => sum + s.amount, 0);
  return { expense, income, net: income - expense, expenseUnknown, byCategory };
}

// ------------------------------------------------------------------ 金額の仮計算
/** 定価からの仮計算。定価がない単位（セット等）は null（推測しない）。 */
export function suggestedAmount(
  product: Pick<Product, "listPriceBox" | "listPricePack"> & { listPriceUnit?: number | null } | undefined,
  unit: PurchaseUnit,
  quantity: number,
): number | null {
  if (!product || !Number.isFinite(quantity) || quantity < 1) return null;
  // BOX=BOX定価 / パック=1パック定価 / セット・個(単品・セット商品)=単品・セット定価。無ければ推測しない
  const unitPrice = unit === "box" ? product.listPriceBox : unit === "pack" ? product.listPricePack : (product.listPriceUnit ?? null);
  return unitPrice == null ? null : unitPrice * quantity;
}

// ------------------------------------------------------------------ 購入原価の紐づけ
export interface CostCandidate {
  purchaseId: string;
  itemId: string;
  label: string;
  date: string | null;
  remaining: number;
  quantity: number;
  amountPaid: number | null;
  unit: PurchaseUnit;
}

/** 購入明細のうち、まだ原価として使われていない数量。 */
export function remainingCostQty(data: AppData, purchaseItemId: string, excludeSaleId?: string): number {
  const item = data.purchases.flatMap((p) => p.items).find((i) => i.id === purchaseItemId);
  if (!item) return 0;
  const used = data.sales
    .filter((s) => s.costPurchaseItemId === purchaseItemId && s.id !== excludeSaleId)
    .reduce((sum, s) => sum + (s.costQuantity ?? 0), 0);
  return Math.max(0, item.quantity - used);
}

export function costCandidates(data: AppData, excludeSaleId?: string): CostCandidate[] {
  const out: CostCandidate[] = [];
  for (const p of data.purchases) {
    if (!isCardPurchase(p)) continue; // 売却の原価に使えるのはカードの購入だけ
    for (const i of p.items) {
      if (!i.id) continue;
      const remaining = remainingCostQty(data, i.id, excludeSaleId);
      if (remaining <= 0) continue;
      out.push({
        purchaseId: p.id,
        itemId: i.id,
        label: `${productName(data, i.productId, i.productLabel)} ${i.quantity}${UNIT_LABEL[i.unit]}`,
        date: flexToJstDate(p.purchasedOn),
        remaining,
        quantity: i.quantity,
        amountPaid: i.amountPaid,
        unit: i.unit,
      });
    }
  }
  return out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/** 購入明細の qty 個分の原価（按分）。購入金額が未入力なら null（0円とみなさない）。 */
export function proratedCost(amountPaid: number | null, purchasedQty: number, costQty: number): number | null {
  if (amountPaid === null || purchasedQty < 1) return null;
  return Math.round((amountPaid * costQty) / purchasedQty);
}

// ------------------------------------------------------------------ 年間売却実績
export interface SellerStats {
  sellerProfileId: string | "all";
  salesCount: number;
  salesAmount: number;
  /** 原価が確定している売却の原価合計 */
  costKnown: number;
  /** 原価が確定している売却の参考利益（売却額-原価-手数料-送料） */
  profitKnown: number;
  /** 原価が確定している売却の売却額 */
  amountWithCost: number;
  /** 原価未設定の売却件数／売却額（利益未確定） */
  costUnknownCount: number;
  amountCostUnknown: number;
  fee: number;
  shipping: number;
}

const emptyStats = (id: SellerStats["sellerProfileId"]): SellerStats => ({
  sellerProfileId: id, salesCount: 0, salesAmount: 0, costKnown: 0, profitKnown: 0, amountWithCost: 0,
  costUnknownCount: 0, amountCostUnknown: 0, fee: 0, shipping: 0,
});

function addSale(st: SellerStats, s: Sale) {
  st.salesCount++;
  st.salesAmount += s.amount;
  st.fee += s.fee;
  st.shipping += s.shipping;
  if (s.costAmount === null) {
    st.costUnknownCount++;
    st.amountCostUnknown += s.amount;
  } else {
    st.costKnown += s.costAmount;
    st.amountWithCost += s.amount;
    st.profitKnown += s.amount - s.costAmount - s.fee - s.shipping;
  }
}

export function annualStats(data: AppData, year: number): { total: SellerStats; bySeller: SellerStats[] } {
  const total = emptyStats("all");
  const map = new Map<string, SellerStats>();
  for (const s of data.sales) {
    if (!s.soldOn.startsWith(`${year}-`)) continue;
    addSale(total, s);
    const st = map.get(s.sellerProfileId) ?? emptyStats(s.sellerProfileId);
    addSale(st, s);
    map.set(s.sellerProfileId, st);
  }
  return { total, bySeller: [...map.values()] };
}

// ------------------------------------------------------------------ 商品別の購入実績（セット構成を含む）
export interface ProductPurchaseRow {
  productId: string;
  /** その商品として直接購入した数量（単位ごと） */
  direct: Partial<Record<PurchaseUnit, number>>;
  /** 直接購入分の支払額の合計（金額未入力の明細は含めない）と、未入力の明細数 */
  directAmount: number;
  directAmountUnknown: number;
  /** セット商品の購入に含まれる構成数量（セット数 × 構成数量）。購入金額は構成商品へ按分せず、二重計上しない */
  viaSet: number;
}

/**
 * 年ごとの商品別購入実績。セット商品の購入は「セット商品1件」として数え、構成商品には数量(参考)だけを加える。
 * 金額はセット商品側にのみ計上し、構成商品へ配らない（二重計上しない）。構成が未登録のセットは構成商品に何も加えない。
 */
export function productPurchaseStats(data: AppData, year: number): ProductPurchaseRow[] {
  const map = new Map<string, ProductPurchaseRow>();
  const row = (id: string) => {
    let r = map.get(id);
    if (!r) {
      r = { productId: id, direct: {}, directAmount: 0, directAmountUnknown: 0, viaSet: 0 };
      map.set(id, r);
    }
    return r;
  };
  const comps = new Map<string, { componentProductId: string; quantity: number }[]>();
  for (const s of data.productSetItems ?? []) comps.set(s.setProductId, [...(comps.get(s.setProductId) ?? []), s]);

  for (const p of data.purchases) {
    const date = flexToJstDate(p.purchasedOn);
    if (!date || !date.startsWith(`${year}-`)) continue;
    if (!isCardPurchase(p)) continue;
    for (const it of p.items) {
      if (!it.productId) continue;
      const r = row(it.productId);
      r.direct[it.unit] = (r.direct[it.unit] ?? 0) + it.quantity;
      if (it.amountPaid === null) r.directAmountUnknown++;
      else r.directAmount += it.amountPaid;
      for (const c of comps.get(it.productId) ?? []) row(c.componentProductId).viaSet += c.quantity * it.quantity;
    }
  }
  return [...map.values()].sort((a, b) => b.directAmount - a.directAmount);
}
