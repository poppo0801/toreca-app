import { formatShort } from "@/lib/datetime";
import { myApplication } from "@/lib/lottery-flow";
import { sanitizeRequirementDetails } from "@/lib/lottery-taxonomy";
import type { AppData, FlexibleDate, Lottery, LotteryGroup } from "@/types/domain";

/**
 * 複数店舗抽選のグループ（Stage 8U-2）の純粋なロジック。
 *  - 親カードは表示・展開専用。子（店舗別の抽選）は従来どおり独立して管理する（応募・当落・スワイプ・編集は抽選ごと）。
 *  - グループ化は「明示的な所属」（手動・一括登録・保存して複製・他店舗に複製・将来のAI）だけで決まる。単に系列名が同じというだけではグループにしない。
 *    既存の所属であっても、店舗以外の抽選条件が一致しない場合は個別に表示する。
 */

export type ListRow = { kind: "single"; key: string; lottery: Lottery } | GroupRow;
export interface GroupRow {
  kind: "group";
  key: string;
  group: LotteryGroup;
  /** 今の一覧（タブ・絞り込み後）に出ている子。一覧の順序のまま */
  members: Lottery[];
  /** 所属している抽選のすべて（除外・取り下げ済みを除く）。件数の表示に使う */
  all: Lottery[];
}

/**
 * 一覧の行を作る。同じグループの子が一覧に2件以上あれば、先頭の子の位置に親カード1枚へまとめる。
 * 1件だけの（他の子が別のタブ・絞り込みで出ていない）グループは、通常のカードとして出す。グループ情報が無いデータ（モック・未適用）は、すべて通常のカード。
 */
export function buildListRows(lotteries: Lottery[], data: Pick<AppData, "lotteries" | "lotteryGroups">): ListRow[] {
  const groups = new Map((data.lotteryGroups ?? []).map((g) => [g.id, g]));
  const allByGroup = new Map<string, Lottery[]>();
  for (const l of data.lotteries) {
    if (l.groupId && groups.has(l.groupId)) {
      const all = allByGroup.get(l.groupId) ?? [];
      all.push(l);
      allByGroup.set(l.groupId, all);
    }
  }
  const eligible = new Set([...allByGroup].filter(([, all]) => canGroupLotteries(all)).map(([id]) => id));
  const visibleByGroup = new Map<string, Lottery[]>();
  for (const l of lotteries) {
    if (l.groupId && eligible.has(l.groupId)) visibleByGroup.set(l.groupId, [...(visibleByGroup.get(l.groupId) ?? []), l]);
  }
  const rows: ListRow[] = [];
  const emitted = new Set<string>();
  for (const l of lotteries) {
    const members = l.groupId ? visibleByGroup.get(l.groupId) : undefined;
    if (!l.groupId || !members || members.length < 2) {
      rows.push({ kind: "single", key: l.id, lottery: l });
      continue;
    }
    if (emitted.has(l.groupId)) continue;
    emitted.add(l.groupId);
    rows.push({ kind: "group", key: `g:${l.groupId}`, group: groups.get(l.groupId)!, members, all: allByGroup.get(l.groupId)! });
  }
  return rows;
}

const flexIso = (f: FlexibleDate): string | null => (f.precision === "date_time" ? f.at : f.precision === "date_only" ? f.date : null);

/** 日時の範囲（最も早い〜最も遅い）。すべて同じなら1つ。不明のみなら null */
export function flexRange(values: FlexibleDate[]): { from: FlexibleDate; to: FlexibleDate; same: boolean } | null {
  const known = values.filter((v) => flexIso(v) !== null);
  if (known.length === 0) return null;
  const sorted = [...known].sort((a, b) => (flexIso(a)! < flexIso(b)! ? -1 : flexIso(a)! > flexIso(b)! ? 1 : 0));
  const from = sorted[0];
  const to = sorted[sorted.length - 1];
  return { from, to, same: flexIso(from) === flexIso(to) };
}

export interface GroupSummary {
  chainId: string;
  chainName: string;
  /** 対象商品（重複を除いた名前）。表示では先頭1〜2件＋「ほかN」に省略する */
  products: string[];
  productsText: string;
  /** 応募期間の表示（例: 「11/5〜11/12」）。店舗により期間が違う場合は範囲＋「店舗により異なる」 */
  periodText: string;
  periodVaries: boolean;
  /** 発表日の表示（例: 「11/15」）。不明は「—」 */
  announceText: string;
  announceVaries: boolean;
  storeCount: number;
  /** 現在のプロフィールが応募済みの店舗数 */
  appliedCount: number;
}

/** 親カードの表示内容。応募済み店舗数は、現在のプロフィールの応募（子の応募状態から導出。親は状態を持たない）から数える */
export function summarizeGroup(row: GroupRow, data: Pick<AppData, "chains" | "products" | "applications" | "accounts">, profileId: string): GroupSummary {
  const all = row.all.length > 0 ? row.all : row.members;
  const names: string[] = [];
  for (const l of all) {
    for (const it of l.items) {
      const p = data.products.find((x) => x.id === it.productId);
      const n = p?.aliases[0] ?? p?.officialName ?? "商品未登録";
      if (!names.includes(n)) names.push(n);
    }
  }
  const short = names.slice(0, 2).join("・");
  const productsText = names.length === 0 ? "商品未登録" : names.length > 2 ? `${short} ほか${names.length - 2}` : short;
  const start = flexRange(all.map((l) => l.applyStart));
  const dead = flexRange(all.map((l) => l.applyDeadline));
  const periodFrom = start ? formatShort(start.from) : "—";
  const periodTo = dead ? formatShort(dead.to) : "—";
  const announce = flexRange(all.map((l) => l.resultDate));
  const chainId = row.group.chainId ?? all[0]?.chainId ?? "";
  return {
    chainId,
    chainName: data.chains.find((c) => c.id === chainId)?.name ?? "",
    products: names,
    productsText,
    periodText: periodFrom === "—" && periodTo === "—" ? "—" : `${periodFrom}〜${periodTo}`,
    periodVaries: !!((start && !start.same) || (dead && !dead.same)),
    announceText: announce ? formatShort(announce.from) : "—",
    announceVaries: !!(announce && !announce.same),
    storeCount: all.length,
    appliedCount: all.filter((l) => !!myApplication(data as AppData, l.id, profileId)).length,
  };
}

/** 日付だけ／時刻まで／不明を別の値として扱い、同じ瞬間はオフセット表記が違っても一致。 */
function exactDate(f?: FlexibleDate): string {
  if (!f || f.precision === "unknown") return "";
  if (f.precision === "date_only") return f.date;
  const ms = Date.parse(f.at);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

/** 共通性の指紋。応募先や情報源のURL、店舗、メモ、個人の応募状況は店舗ごとに保持する。 */
export function commonality(l: Lottery) {
  return {
    chain: l.chainId,
    products: JSON.stringify(l.items.map((i) => [i.productId, i.quantity, i.unit]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))),
    start: exactDate(l.applyStart),
    deadline: exactDate(l.applyDeadline),
    announce: exactDate(l.resultDate),
    announceEnd: l.resultEndDate ?? "",
    procedureStart: exactDate(l.procedureStart),
    procedureDeadline: exactDate(l.procedureDeadline),
    split: l.procedureSplit === true,
    receiveStart: l.procedureSplit ? exactDate(l.receiveStart) : "",
    receiveDeadline: l.procedureSplit ? exactDate(l.receiveDeadline) : "",
    applyMethod: l.applyMethod,
    receiveMethod: l.receiveMethod,
    announceMethods: JSON.stringify([...(l.announcementMethods ?? [])].sort()),
    announceTarget: l.announcementTarget ?? "",
    announcementMethod: normText(l.announcementMethod ?? ""),
    multiMode: l.multiMode,
    kind: l.kind ?? "normal",
    validUntil: l.validUntil ?? "",
    boxShrink: l.boxShrinkHint ?? "",
    limitBasis: l.limit.basis,
    limitCount: l.limit.maxCount,
    conditions: normText(l.conditionsText ?? ""),
    verifications: normText(l.verificationText ?? ""),
    requirementTags: JSON.stringify([...(l.requirementTags ?? [])].sort()),
    requirementLogic: l.requirementLogic ?? "and",
    requirementDetails: JSON.stringify(sanitizeRequirementDetails(l.requirementDetails)),
  };
}
export const commonalityKey = (l: Lottery): string => JSON.stringify(commonality(l));

/** 同一系列で、別々の固定店舗の抽選。応募期間の不明を一致とはみなさない。 */
export function canGroupLotteries(lotteries: Lottery[]): boolean {
  const first = lotteries[0];
  if (lotteries.length < 2 || !first.chainId || !first.items.length || !exactDate(first.applyStart) || !exactDate(first.applyDeadline)) return false;
  const fingerprint = commonalityKey(first);
  const stores = new Set<string>();
  for (const l of lotteries) {
    if (!l.storeId || stores.has(l.storeId) || (l.storeMode ?? "fixed") !== "fixed" || l.formDecl?.form === "store_select" || commonalityKey(l) !== fingerprint) return false;
    stores.add(l.storeId);
  }
  return true;
}

/** 手動グループ化の候補: 共通条件が確認できる、もう一方の店舗の未所属抽選のみ。 */
export function suggestGroupMates(base: Lottery, all: Lottery[]): Lottery[] {
  return all.filter((l) => l.id !== base.id && !l.groupId && canGroupLotteries([base, l]));
}

/** グループ化の根拠（basis）。共通している項目と、異なる項目を記録する（手動・AIのどちらでも、あとから確認できる）。店舗ごとの情報源URLは比較に含めない */
export function groupBasis(lotteries: Lottery[]): { common: string[]; differs: string[]; chainId: string | null; lotteryCount: number } {
  if (lotteries.length === 0) return { common: [], differs: [], chainId: null, lotteryCount: 0 };
  const fields = Object.keys(commonality(lotteries[0])) as (keyof ReturnType<typeof commonality>)[];
  const common: string[] = [];
  const differs: string[] = [];
  for (const f of fields) (new Set(lotteries.map((l) => commonality(l)[f])).size === 1 ? common : differs).push(f);
  return { common, differs, chainId: lotteries[0]?.chainId ?? null, lotteryCount: lotteries.length };
}

/** 抽選の短い名前（店舗・商品・締切）。グループの管理や除外の参照先の選択で使う */
export function lotteryLabel(l: Lottery, data: Pick<AppData, "stores" | "products">): string {
  const store = data.stores.find((s) => s.id === l.storeId)?.name ?? "";
  const products = l.items.map((i) => data.products.find((p) => p.id === i.productId)?.officialName ?? "").filter(Boolean).join("・");
  const d = l.applyDeadline.precision === "date_time" ? l.applyDeadline.at.slice(0, 10) : l.applyDeadline.precision === "date_only" ? l.applyDeadline.date : "";
  return [store, products, d ? `〜${d.slice(5).replace("-", "/")}` : ""].filter(Boolean).join(" ") || "（名称なし）";
}

// ---------------------------------------------------------------------------------------------
// 親カード・子カードの表示用（Stage UI-1）。グループ化の判定ロジックは変えない（表示のための集計だけ）。
//  - 親カードには、**グループ内で実際に共通している項目だけ**を出す。異なる項目を、特定の店舗の値で代表させない。
//  - 子カードは、親と共通する項目（商品・日程・条件）を繰り返さず、**異なる項目だけ**を示す。
// ---------------------------------------------------------------------------------------------

export interface CommonFlex {
  /** すべての抽選で同じ（不明も含めて同じ）か */
  same: boolean;
  /** same のときの共通の値（全部不明なら null） */
  value: FlexibleDate | null;
}

export interface GroupDetail {
  /** 商品の正式名称（略称を使わない）。重複を除く */
  productNames: string[];
  /** 全抽選で商品の組が同じ（親の商品として表示してよい） */
  productsCommon: boolean;
  /** 親に表示する商品（画像・名称）。共通のときだけ。共通でないときは null（特定の抽選の商品で代表させない） */
  headProductId: string | null;
  applyStart: CommonFlex;
  applyDeadline: CommonFlex;
  resultDate: CommonFlex;
  /** 応募条件の本文がすべて同じ（または空）か */
  conditionsCommon: boolean;
  /** 応募済みの集計。分母の単位: 店舗（各抽選が別々の店舗）／件（店舗選択式・同じ店舗の抽選を含むなど、店舗数と一致しない） */
  applied: number;
  total: number;
  unit: "店舗" | "件";
}

const commonFlex = (values: FlexibleDate[]): CommonFlex => {
  const isos = values.map(flexIso);
  const first = isos[0] ?? null;
  const same = isos.every((x) => x === first);
  return { same, value: same && first !== null ? values[0] : null };
};
const normText = (s: string) => s.normalize("NFKC").replace(/[\s　]+/g, "");

export function summarizeGroupDetail(row: GroupRow, data: Pick<AppData, "products" | "applications" | "accounts">, profileId: string): GroupDetail {
  const all = row.all.length > 0 ? row.all : row.members;
  const nameOf = (id: string) => data.products.find((p) => p.id === id)?.officialName ?? "商品未登録";
  const sets = all.map((l) => [...new Set(l.items.map((i) => i.productId))].sort().join(","));
  const productsCommon = sets.every((s) => s === sets[0]);
  const names: string[] = [];
  for (const l of all) for (const it of l.items) if (!names.includes(nameOf(it.productId))) names.push(nameOf(it.productId));
  const conds = all.map((l) => normText(l.conditionsText ?? ""));
  const storeIds = all.map((l) => l.storeId).filter((x): x is string => !!x);
  const everyOwnStore = all.every((l) => l.storeMode !== "select_on_apply" && !!l.storeId) && new Set(storeIds).size === all.length;
  return {
    productNames: names,
    productsCommon,
    headProductId: productsCommon ? (all[0]?.items[0]?.productId ?? null) : null,
    applyStart: commonFlex(all.map((l) => l.applyStart)),
    applyDeadline: commonFlex(all.map((l) => l.applyDeadline)),
    resultDate: commonFlex(all.map((l) => l.resultDate)),
    conditionsCommon: conds.every((c) => c === conds[0]),
    applied: all.filter((l) => !!myApplication(data as AppData, l.id, profileId)).length,
    total: all.length,
    unit: everyOwnStore ? "店舗" : "件",
  };
}

export interface ChildDiff {
  start?: FlexibleDate;
  deadline?: FlexibleDate;
  result?: FlexibleDate;
  /** 親と商品の組が異なるときの、この抽選の商品（正式名称） */
  products?: string[];
  conditions?: string;
}

/** 子の抽選で、親（グループ共通）と異なる項目だけを返す。共通の項目は返さない（子カードで繰り返さない） */
export function childDiff(l: Lottery, d: GroupDetail, data: Pick<AppData, "products">): ChildDiff {
  const out: ChildDiff = {};
  if (!d.applyStart.same) out.start = l.applyStart;
  if (!d.applyDeadline.same) out.deadline = l.applyDeadline;
  if (!d.resultDate.same) out.result = l.resultDate;
  if (!d.productsCommon) out.products = [...new Set(l.items.map((i) => data.products.find((p) => p.id === i.productId)?.officialName ?? "商品未登録"))];
  if (!d.conditionsCommon && (l.conditionsText ?? "").trim()) out.conditions = l.conditionsText.trim();
  return out;
}

/** 店舗の住所から「市区町村」だけを取り出す（都道府県のあとの最初の「…市／区／町／村／郡」）。住所が無い・読み取れないときは空 */
export function cityOfAddress(address: string | null | undefined, prefecture: string): string {
  const a = (address ?? "").normalize("NFKC").replace(/^〒?\s*\d{3}-?\d{4}\s*/, "").trim();
  const rest = prefecture && a.startsWith(prefecture) ? a.slice(prefecture.length) : a.replace(/^.+?[都道府県]/, "");
  const m = /^(.+?[市区町村郡])/.exec(rest.trim());
  return m ? m[1] : "";
}
