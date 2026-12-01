import { profileSeesLottery } from "@/lib/eligibility";
import { formatFlexMdW, formatPeriodMdW, formatResultMdW, formatShort, isPast, isResultFinished, hasResultEndOnly, isResultInPeriod, jstDateString, resultStartDay } from "@/lib/datetime";
import type { AppData, Application, FlexibleDate, Lottery, LotteryKind } from "@/types/domain";

/**
 * 抽選の流れ（当落発表の状況・当選後の購入/受取の進み具合・継続抽選の整理）の判定。純関数。
 * 応募済みタブ・当選タブ・スワイプ操作・通知が、同じ判定を共用する。
 */

export const KIND_LABEL: Record<LotteryKind, string> = { normal: "通常抽選", ongoing: "継続抽選", invite: "招待制販売" };

export const kindOf = (l: Pick<Lottery, "kind">): LotteryKind => l.kind ?? "normal";

/** 現在のプロフィールの、有効な（取り消されていない）応募 */
export function myApplication(data: AppData, lotteryId: string, profileId: string): Application | undefined {
  const accountIds = new Set(data.accounts.filter((a) => a.profileId === profileId).map((a) => a.id));
  return data.applications.find((a) => a.lotteryId === lotteryId && a.state === "applied" && accountIds.has(a.accountId));
}

// ------------------------------------------------------------------ 継続抽選・招待制販売

/** 応募済みタブの「継続中の抽選」: 現在のプロフィールが応募中（結果待ち）の、通常でない抽選 */
export function ongoingFor(data: AppData, profileId: string): Lottery[] {
  return data.lotteries.filter((l) => kindOf(l) !== "normal" && profileSeesLottery(data, profileId, l) && myApplication(data, l.id, profileId)?.result === "pending");
}

export interface OngoingGroup {
  chainId: string;
  kind: LotteryKind;
  /** 招待制は商品ごと、継続抽選は複数商品を1応募にまとめて1行 */
  rows: { lottery: Lottery; label: string; state: string }[];
}

/** 系列単位に整理した、継続中の抽選の一覧（折りたたみ表示用） */
export function groupOngoing(data: AppData, profileId: string, productName: (productId: string) => string): OngoingGroup[] {
  const groups = new Map<string, OngoingGroup>();
  for (const l of ongoingFor(data, profileId)) {
    const kind = kindOf(l);
    const key = `${l.chainId}|${kind}`;
    const g = groups.get(key) ?? { chainId: l.chainId, kind, rows: [] };
    const label = l.items.length <= 1 ? productName(l.items[0]?.productId ?? "") : `対象商品${l.items.length}件`;
    g.rows.push({ lottery: l, label, state: kind === "invite" ? "招待待ち" : "抽選継続中" });
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.chainId.localeCompare(b.chainId));
}

// ------------------------------------------------------------------ 当落発表の状況

/** 発表の判定に使う項目（applyDeadline は、発表開始が未登録のときの期間中判定にだけ使う） */
type ResultFields = Pick<Lottery, "resultDate" | "resultEndDate"> & Partial<Pick<Lottery, "applyDeadline">>;

export type ResultStage = "unknown" | "before" | "in_period" | "overdue";

/** 発表の状況。unknown=発表日不明 / before=発表前 / in_period=発表日（期間中を含む） / overdue=発表日を過ぎている */
export function resultStage(l: ResultFields, now: Date): ResultStage {
  if (l.resultDate.precision === "unknown" && !l.resultEndDate) return "unknown";
  if (isResultFinished(l, now) === true) return "overdue";
  // 開始が未登録（終了日だけ）: 応募締切の翌日（内部の推定）以降なら発表期間中。推定できなければ判定しない（unknown）
  if (hasResultEndOnly(l)) return isResultInPeriod(l, now) ? "in_period" : "unknown";
  const start = resultStartDay(l);
  if (!start) return "unknown";
  const today = jstDateString(now);
  const started = l.resultDate.precision === "date_time" ? new Date(l.resultDate.at).getTime() <= now.getTime() : today >= start;
  if (started || isResultInPeriod(l, now)) return "in_period";
  return "before";
}

/** 発表基準のカウントダウン表示。発表日不明は null（無理に出さない） */
export function resultCountdown(l: ResultFields, now: Date): { label: string; tone: "normal" | "warn" | "info" | "danger" } | null {
  const stage = resultStage(l, now);
  if (stage === "unknown") return null;
  if (stage === "overdue") return { label: "結果未確認", tone: "danger" };
  if (stage === "in_period") return { label: "発表期間中", tone: "info" };
  const start = resultStartDay(l)!;
  const days = Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${jstDateString(now)}T00:00:00Z`)) / 86_400_000);
  if (l.resultDate.precision === "date_time") {
    const min = Math.floor((new Date(l.resultDate.at).getTime() - now.getTime()) / 60_000);
    if (min < 60) return { label: `あと${Math.max(min, 0)}分`, tone: "warn" };
    if (min < 1440) return { label: `あと${Math.floor(min / 60)}時間`, tone: "warn" };
  }
  return { label: `あと${days}日`, tone: days < 3 ? "warn" : "normal" };
}

/** 発表前の当落記録は確認ダイアログを出す（誤登録防止） */
export const needsResultConfirm = (l: ResultFields, now: Date): boolean => resultStage(l, now) === "before";

// ------------------------------------------------------------------ 当選後の購入・受取

export type WonStage = "purchase" | "receive" | "done";
/** waiting_start=期間前 / open=期間中（または期限のみ） / overdue=期限超過 / unknown=期限未確認 / done=完了 */
export type WonStatus = "waiting_start" | "open" | "overdue" | "unknown" | "done";

export interface WonProgress {
  stage: WonStage;
  status: WonStatus;
  /** 次に押せる記録。なし=完了 */
  action: "purchase" | "receive" | null;
  /** 表示する期限 */
  deadline: FlexibleDate;
  /** カードに出す短い文言（例: 購入期限 11/7 / 受取可能 〜11/20 / 期限超過 / 完了） */
  label: string;
  /** スワイプでの記録を許すか（期間前は不可） */
  swipeable: boolean;
}

const UNKNOWN: FlexibleDate = { precision: "unknown" };

function startedOn(v: FlexibleDate, now: Date): boolean {
  if (v.precision === "unknown") return true;
  if (v.precision === "date_only") return jstDateString(now) >= v.date;
  return new Date(v.at).getTime() <= now.getTime();
}

/**
 * 購入と受取を別々に記録する抽選か。期間を分けて登録した抽選（procedureSplit）に加え、
 * 受取方法が通販・発送の抽選は、購入と受取が別の出来事なので期間が分かれていなくても別々に記録する。
 */
export const hasSeparateSteps = (l: Pick<Lottery, "procedureSplit" | "receiveMethod">): boolean => l.procedureSplit === true || l.receiveMethod === "shipping";

/**
 * カードの右側に出す期間（購入期間。購入と受取が分かれている抽選は受取期間）。
 * 応募締切などで代用せず、未設定なら null（呼び出し側で「未定」を出す）。
 */
export function displayPeriod(l: Pick<Lottery, "procedureSplit" | "procedureStart" | "procedureDeadline" | "receiveStart" | "receiveDeadline">, now: Date): { label: "購入" | "受取"; text: string | null } {
  if (l.procedureSplit === true) return { label: "受取", text: formatPeriodMdW(l.receiveStart ?? UNKNOWN, l.receiveDeadline ?? UNKNOWN, now) };
  return { label: "購入", text: formatPeriodMdW(l.procedureStart, l.procedureDeadline, now) };
}

/**
 * 当選タブの詳細カードの期間。購入と受取が分かれていれば「購入」「受取」を1行ずつ、共通の期間なら「受取」だけ。
 * 曜日つき・時刻なし。未設定は text=null（呼び出し側で「未定」）。
 */
export function wonPeriodRows(l: Pick<Lottery, "procedureSplit" | "procedureStart" | "procedureDeadline" | "receiveStart" | "receiveDeadline">, now: Date): { label: "購入" | "受取"; text: string | null }[] {
  if (l.procedureSplit === true) {
    return [
      { label: "購入", text: formatPeriodMdW(l.procedureStart, l.procedureDeadline, now) },
      { label: "受取", text: formatPeriodMdW(l.receiveStart ?? UNKNOWN, l.receiveDeadline ?? UNKNOWN, now) },
    ];
  }
  return [{ label: "受取", text: formatPeriodMdW(l.procedureStart, l.procedureDeadline, now) }];
}

/** 受取（または購入・受取共通）の期間 */
/** 当選後の手続きが終わったか（受取済み・辞退）。当選タブ・通知の「未完了の当選」の判定に使う（2026-12） */
export const isAwardClosed = (f: Application["fulfillment"]): boolean => f === "purchased" || f === "declined";

export function receivePeriod(l: Pick<Lottery, "procedureSplit" | "procedureStart" | "procedureDeadline" | "receiveStart" | "receiveDeadline">): { start: FlexibleDate; deadline: FlexibleDate } {
  return l.procedureSplit ? { start: l.receiveStart ?? UNKNOWN, deadline: l.receiveDeadline ?? UNKNOWN } : { start: l.procedureStart, deadline: l.procedureDeadline };
}

/**
 * 当選後の進み具合（プロフィール単位）。
 * 分離していない抽選は購入・受取が同じ期間で「受取を記録」だけ。分離している抽選は 購入 → 受取 の順。
 * fulfillment: none=未手続き / procedure_done=購入手続き済み（受取待ち） / purchased=受取済み（完了） / declined=辞退（完了扱い。2026-12）。
 */
export function wonProgress(l: Lottery, app: Pick<Application, "fulfillment">, now: Date): WonProgress {
  if (app.fulfillment === "purchased") return { stage: "done", status: "done", action: null, deadline: UNKNOWN, label: "完了", swipeable: false };
  if (app.fulfillment === "declined") return { stage: "done", status: "done", action: null, deadline: UNKNOWN, label: "辞退", swipeable: false };
  const split = hasSeparateSteps(l);
  const purchaseStage = split && app.fulfillment === "none";
  // 発送で受取の期間を登録していない場合、受取の期限は分からない（購入の期間を受取の期限として扱わない）
  const shippingNoReceiveDates = split && l.procedureSplit !== true && l.receiveStart == null && l.receiveDeadline == null;
  if (!purchaseStage && shippingNoReceiveDates) return { stage: "receive", status: "open", action: "receive", deadline: UNKNOWN, label: "受取待ち（発送）", swipeable: true };
  const period = purchaseStage ? { start: l.procedureStart, deadline: l.procedureDeadline } : receivePeriod(l);
  const stage: WonStage = purchaseStage ? "purchase" : "receive";
  const action = purchaseStage ? "purchase" : "receive";
  const base = { stage, action, deadline: period.deadline } as const;

  if (period.deadline.precision !== "unknown" && isPast(period.deadline, now) === true) return { ...base, status: "overdue", label: "期限超過", swipeable: true };
  if (!startedOn(period.start, now)) {
    const from = period.start.precision === "unknown" ? "" : (formatFlexMdW(period.start, now) ?? "");
    return { ...base, status: "waiting_start", label: `${from}から${stage === "purchase" ? "購入" : "受取"}`, swipeable: false };
  }
  if (period.deadline.precision === "unknown") return { ...base, status: "unknown", label: stage === "purchase" ? "購入期限未確認" : "受取期限未確認", swipeable: true };
  const until = formatFlexMdW(period.deadline, now) ?? formatShort(period.deadline);
  if (stage === "purchase") return { ...base, status: "open", label: `購入期限 ${until}`, swipeable: true };
  // 受取待ち: 購入済み（分離）または購入・受取共通の期間
  const inWindow = period.start.precision !== "unknown";
  return { ...base, status: "open", label: inWindow ? `受取可能 〜${until}` : `${split ? "受取期限" : "購入・受取期限"} ${until}`, swipeable: true };
}

/**
 * 当選の購入・受取が「今、対応が必要」か（当選タブのバッジ用・Stage 7B）。
 *  - 購入期間中の未購入／受取期間中の未受取（期限内）→ 必要
 *  - 期限を過ぎても未処理（期限超過）→ 必要（対応漏れを防ぐ。購入・受取の記録をすれば消える）
 *  - 期間の開始前（waiting_start）・完了 → 不要
 *  - 期限が未確認のとき: 開始日が分かっていて始まっていれば必要。期間がまったく未設定なら、対応が必要と確実に言えないので不要
 */
export function wonNeedsAction(l: Lottery, app: Pick<Application, "fulfillment">, now: Date): boolean {
  const p = wonProgress(l, app, now);
  if (p.status === "open" || p.status === "overdue") return true;
  if (p.status !== "unknown") return false;
  const startOf = p.stage === "purchase" ? l.procedureStart : receivePeriod(l).start;
  return startOf.precision !== "unknown";
}

/** 当選タブの並び: 要確認(期限超過) → 期限の近い順 → 期限未確認 → 完了 */
export function wonSortRank(p: WonProgress): number {
  if (p.status === "overdue") return 0;
  if (p.status === "done") return 4;
  if (p.status === "unknown" || p.status === "waiting_start") return 3;
  return 1;
}

/** 発表日の表示（太字で強調する用）。曜日つき・時刻なし。不明は「発表日未確認」 */
export const resultDayText = (l: ResultFields, now: Date): string => formatResultMdW(l, now) ?? "発表日未確認";
