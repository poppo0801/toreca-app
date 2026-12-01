/**
 * 系列・店舗別の相場調査履歴（2026-12・純関数）。151図鑑と相場調査メモの価格記録を、系列・店舗を起点に見る。
 *  - 専用のデータは作らない。既存の価格記録（と更新・完売の事象）をそのまま使う。
 *  - 系列・店舗の候補は、相場調査の記録がある系列・店舗だけ（調査していない店舗を大量に出さない）。系列全体の表示もできる。
 *  - 一覧の1行 = 同じカード（収録セット・商品コード・レアリティ）× 同じ系列＋店舗 × 同じ状態ランク。状態ランクが違う記録は別の行。
 *  - 最新の調査価格 = 実際に記録した最新の価格（未調査の現在価格を推定しない）。前回の調査価格 = その前に記録した価格。
 *    同じ日・同じ価格の記録が両方の記録元にある（同じ調査の二重入力）ときは、前回として数えない。
 *  - 最終調査日 = 最新の記録の調査日と「更新（価格の変更なしで再確認）」の新しい方。完売の状況は最新の記録の状態。
 */
import { cardKeyOf, type DailyRecord } from "@/lib/zukan/daily";
import { normStore, rankOrder } from "@/lib/zukan/zukan";

export interface SurveyStoreOption {
  storeKey: string;
  storeName: string;
  count: number;
  lastOn: string;
}
export interface SurveyChainOption {
  chainKey: string;
  chainName: string;
  count: number;
  lastOn: string;
  stores: SurveyStoreOption[];
}

const dayOf = (r: DailyRecord): string => (r.lastConfirmedOn && r.lastConfirmedOn > (r.surveyedOn ?? "") ? r.lastConfirmedOn : (r.surveyedOn ?? r.createdAt.slice(0, 10)));

/** 調査記録のある系列・店舗（最近調査した順）。表記は最新の記録に合わせる */
export function surveyStores(records: readonly DailyRecord[]): SurveyChainOption[] {
  const chains = new Map<string, SurveyChainOption & { nameAt: string; storeMap: Map<string, SurveyStoreOption & { nameAt: string }> }>();
  for (const r of records) {
    const ck = normStore(r.chainName);
    const sk = normStore(r.storeName);
    if (!ck && !sk) continue;
    const day = dayOf(r);
    let c = chains.get(ck);
    if (!c) chains.set(ck, (c = { chainKey: ck, chainName: r.chainName.trim(), nameAt: r.createdAt, count: 0, lastOn: day, stores: [], storeMap: new Map() }));
    c.count++;
    if (day > c.lastOn) c.lastOn = day;
    if (r.createdAt > c.nameAt) Object.assign(c, { chainName: r.chainName.trim(), nameAt: r.createdAt });
    let s = c.storeMap.get(sk);
    if (!s) c.storeMap.set(sk, (s = { storeKey: sk, storeName: r.storeName.trim(), nameAt: r.createdAt, count: 0, lastOn: day }));
    s.count++;
    if (day > s.lastOn) s.lastOn = day;
    if (r.createdAt > s.nameAt) Object.assign(s, { storeName: r.storeName.trim(), nameAt: r.createdAt });
  }
  const byRecent = <T extends { lastOn: string; count: number }>(a: T, b: T) => b.lastOn.localeCompare(a.lastOn) || b.count - a.count;
  return [...chains.values()]
    .map((c) => ({ chainKey: c.chainKey, chainName: c.chainName, count: c.count, lastOn: c.lastOn, stores: [...c.storeMap.values()].map((s) => ({ storeKey: s.storeKey, storeName: s.storeName, count: s.count, lastOn: s.lastOn })).sort(byRecent) }))
    .sort(byRecent);
}

/** 系列・店舗の候補の絞り込み（全角半角・大小・空白の差を無視した部分一致。系列名か店舗名のどちらかに一致） */
export function filterSurveyStores(options: readonly SurveyChainOption[], query: string): SurveyChainOption[] {
  const q = normStore(query);
  if (!q) return [...options];
  return options
    .map((c) => (normStore(c.chainName).includes(q) ? c : { ...c, stores: c.stores.filter((s) => normStore(s.storeName).includes(q)) }))
    .filter((c) => normStore(c.chainName).includes(q) || c.stores.length > 0);
}

export interface SurveyTarget {
  chainKey: string;
  /** null = 系列全体 */
  storeKey: string | null;
}

export interface HistoryRow {
  key: string;
  cardName: string;
  setName: string;
  cardNumber: string;
  rarity: string;
  condition: string;
  chainName: string;
  storeName: string;
  /** 最新の記録（価格の更新・再確認・完売の操作の対象） */
  latest: DailyRecord;
  latestPrice: number;
  previousPrice: number | null;
  /** 最新 − 前回（前回が無ければ null） */
  diff: number | null;
  /** 最終調査日（調査日と再確認の新しい方） */
  lastOn: string;
  soldOut: boolean;
  /** この行の全ての記録（新しい順）。価格の推移 */
  records: DailyRecord[];
}

const newestFirst = (a: DailyRecord, b: DailyRecord) => (b.surveyedOn ?? "").localeCompare(a.surveyedOn ?? "") || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

/** 選んだ系列（・店舗）の調査記録を、カード×店舗×状態ランクごとの行にする */
export function surveyHistory(records: readonly DailyRecord[], target: SurveyTarget): HistoryRow[] {
  const groups = new Map<string, DailyRecord[]>();
  for (const r of records) {
    if (normStore(r.chainName) !== target.chainKey) continue;
    if (target.storeKey !== null && normStore(r.storeName) !== target.storeKey) continue;
    const k = `${cardKeyOf(r)}#${normStore(r.storeName)}#${r.condition}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()].map(([key, rs]) => {
    const sorted = [...rs].sort(newestFirst);
    const head = sorted[0];
    // 同じ調査の二重入力（同じ日・同じ価格の別の記録元）は1つの調査として扱う。そのうち最後に確認（更新・完売）された記録を、表示と操作の対象にする
    const dups = sorted.filter((r) => r === head || (r.surveyedOn === head.surveyedOn && r.priceYen === head.priceYen && r.source !== head.source));
    const latest = [...dups].sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || b.createdAt.localeCompare(a.createdAt))[0];
    // 前回: 最新の調査（二重入力を含む）より前の記録
    const prev = sorted.find((r) => !dups.includes(r));
    return {
      key,
      cardName: latest.cardName,
      setName: latest.setName,
      cardNumber: latest.cardNumber,
      rarity: latest.rarity,
      condition: latest.condition,
      chainName: latest.chainName,
      storeName: latest.storeName,
      latest,
      latestPrice: latest.priceYen,
      previousPrice: prev ? prev.priceYen : null,
      diff: prev ? latest.priceYen - prev.priceYen : null,
      lastOn: dayOf(latest),
      soldOut: !!latest.soldOut,
      records: sorted,
    };
  });
}

export type HistorySort = "date" | "price" | "rank";
export const HISTORY_SORT_LABEL: Record<HistorySort, string> = { date: "最終調査日", price: "価格", rank: "状態ランク" };

/** 並べ替え: 最終調査日（新しい順）／価格（安い順）／状態ランク（良い順→価格の安い順）。同じならカード名順 */
export function sortHistory(rows: readonly HistoryRow[], sort: HistorySort): HistoryRow[] {
  const name = (a: HistoryRow, b: HistoryRow) => a.cardName.localeCompare(b.cardName, "ja") || a.key.localeCompare(b.key);
  return [...rows].sort((a, b) => {
    if (sort === "price") return a.latestPrice - b.latestPrice || name(a, b);
    if (sort === "rank") return rankOrder(a.condition) - rankOrder(b.condition) || a.latestPrice - b.latestPrice || name(a, b);
    return b.lastOn.localeCompare(a.lastOn) || name(a, b);
  });
}
