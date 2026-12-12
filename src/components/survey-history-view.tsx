"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Loader2, Search } from "lucide-react";
import { loadSurveyHistoryAction, recordEventAction } from "@/app/(app)/market-memo/daily-actions";
import { addMarketPriceAction } from "@/app/(app)/market-memo/actions";
import { addZukanPriceAction } from "@/app/(app)/zukan/actions";
import { useApp } from "@/components/app-provider";
import { compareDate } from "@/components/compare-row";
import { DexImage } from "@/components/dex-image";
import { PackCode, PackName } from "@/components/pack-label";
import { RankBadge } from "@/components/rank-badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { DailyRecord } from "@/lib/zukan/daily";
import { matchPokemonByCardName } from "@/lib/zukan/pokemon-match";
import { filterSurveyStores, HISTORY_SORT_LABEL, sortHistory, surveyHistory, surveyStores, type HistoryRow, type HistorySort, type SurveyChainOption, type SurveyTarget } from "@/lib/zukan/survey-history";
import { parseAmount } from "@/lib/zukan/zukan";
import { cn } from "@/lib/utils";

const yen = (v: number) => `${v.toLocaleString("ja-JP")}円`;
const STORAGE_KEY = "toremane.surveyHistory.target";

/** 前回の選択（端末ごとの便利機能。読めなくても動く） */
function readTarget(): SurveyTarget | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as SurveyTarget | null;
    return v && typeof v.chainKey === "string" ? { chainKey: v.chainKey, storeKey: typeof v.storeKey === "string" ? v.storeKey : null } : null;
  } catch {
    return null;
  }
}
function writeTarget(t: SurveyTarget) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
  } catch {
    /* 保存できなくても選択は使える */
  }
}

/** 系列・店舗の選択（調査記録のある系列・店舗だけ。文字で絞り込み。系列を選ぶと系列全体、店舗を選ぶとその店舗） */
function StorePicker({ options, value, onPick }: { options: SurveyChainOption[]; value: SurveyTarget | null; onPick: (t: SurveyTarget) => void }) {
  const [q, setQ] = useState("");
  const shown = filterSurveyStores(options, q);
  return (
    <div className="space-y-2" data-testid="history-store-picker">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="系列・店舗を検索" aria-label="系列・店舗を検索" className="h-11 w-full rounded-md border bg-input pl-8 pr-2 text-sm" data-testid="history-store-search" />
      </label>
      {shown.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{options.length === 0 ? "まだ相場調査の記録がありません。" : "該当する系列・店舗がありません。"}</p>}
      <ul className="space-y-1.5">
        {shown.map((c) => (
          <li key={c.chainKey} className="rounded-lg border bg-card p-1.5" data-testid="history-chain">
            <button type="button" onClick={() => onPick({ chainKey: c.chainKey, storeKey: null })} className={cn("flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm font-bold", value?.chainKey === c.chainKey && value.storeKey === null && "bg-primary text-primary-foreground")} data-testid="history-chain-all">
              <span className="min-w-0 truncate">{c.chainName || "系列未入力"}</span>
              <span className="shrink-0 text-[11px] font-normal opacity-80">系列全体 {c.count}件</span>
            </button>
            <div className="mt-1 flex flex-wrap gap-1 px-1">
              {c.stores.map((s) => (
                <button
                  key={s.storeKey}
                  type="button"
                  onClick={() => onPick({ chainKey: c.chainKey, storeKey: s.storeKey })}
                  className={cn("min-h-9 max-w-full truncate rounded-full border px-2.5 text-xs", value?.chainKey === c.chainKey && value.storeKey === s.storeKey ? "border-primary bg-primary text-primary-foreground" : "bg-input")}
                  data-testid="history-store"
                >
                  {s.storeName || "店舗未入力"}
                  <span className="ml-1 opacity-70">{s.count}</span>
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 一覧の1行（相場調査メモの一覧に合わせたコンパクトな2行）。タップで詳細（価格の更新・変更なしの再調査・完売） */
function HistoryItem({ row, chainWide, onOpen }: { row: HistoryRow; chainWide: boolean; onOpen: () => void }) {
  const dex = matchPokemonByCardName(row.cardName);
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn("flex w-full items-center gap-2 rounded-xl border bg-card py-1.5 pl-2 pr-2.5 text-left", row.soldOut && "opacity-75")} aria-label={`${row.cardName} ${row.condition} ${row.storeName} ${yen(row.latestPrice)}の詳細を開く`} data-testid="history-row" data-soldout={row.soldOut ? "true" : "false"}>
        {dex ? <DexImage no={dex.no} name={dex.name} className="size-9 shrink-0" /> : <span className="size-9 shrink-0" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-bold leading-tight" data-testid="history-card-name">
              {row.cardName}
            </span>
            <PackCode code={row.cardNumber} />
            {row.rarity && <span className="shrink-0 text-[11px] font-bold">{row.rarity}</span>}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-muted-foreground">
            <span className="min-w-0 flex-1 truncate" data-testid="history-sub">
              {chainWide ? `${row.storeName}${row.setName ? " ・ " : ""}` : ""}
              {row.setName}
            </span>
            <span className="shrink-0 tabular-nums" data-testid="history-date">
              {compareDate(row.lastOn)}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="flex items-center gap-1.5">
            {row.soldOut && <span className="rounded border border-danger px-1 text-[10px] font-bold leading-4 text-danger">完売</span>}
            <RankBadge rank={row.condition} />
            <b className="min-w-[4.25rem] whitespace-nowrap text-right text-[15px] font-bold tabular-nums" data-testid="history-price">
              {yen(row.latestPrice)}
            </b>
          </span>
          <PriceChange row={row} />
        </span>
      </button>
    </li>
  );
}

/** 前回の調査価格と変動（▲値上がり・▼値下がり・変動なし）。前回が無ければ「前回なし」 */
function PriceChange({ row }: { row: HistoryRow }) {
  if (row.previousPrice === null) return <span className="text-[10px] text-muted-foreground">前回なし</span>;
  const d = row.diff ?? 0;
  return (
    <span className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground" data-testid="history-change">
      前回 {yen(row.previousPrice)}
      <span className={cn("ml-1 font-bold", d > 0 ? "text-danger" : d < 0 ? "text-success" : "")}>{d > 0 ? `▲${d.toLocaleString("ja-JP")}` : d < 0 ? `▼${(-d).toLocaleString("ja-JP")}` : "±0"}</span>
    </span>
  );
}

/** 詳細: 価格の推移と、店頭での更新（変更なしの再調査・新しい価格・完売）。記録は既存の価格記録に追加する（過去の記録は残る） */
function HistoryDetail({ row, profileId, today, onClose, onChanged }: { row: HistoryRow; profileId: string; today: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const latest = row.latest;
  const l = row.records.find((r) => selectedId === `${r.source}:${r.id}`) ?? latest;
  const historical = l.id !== latest.id || l.source !== latest.source;
  const ref = [{ source: l.source, id: l.id }];
  const run = async (key: string, f: () => Promise<{ ok: true } | { ok: false; error: string }>, msg: string) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      const r = await f();
      if (!r.ok) return setError(r.error);
      await onChanged();
      setDone(msg);
      if (key === "price") {
        setPrice("");
        setSelectedId(null);
      }
    } catch {
      setError("保存結果を確認できませんでした。再度操作する前に記録をご確認ください。");
    } finally {
      setBusy(null);
    }
  };
  /** 今日の価格として追記し、元の記録は残す。採用した行の系列・店舗・カード・状態を使う。 */
  const addPrice = async (useSelectedPrice = false) => {
    const amount = useSelectedPrice ? l.priceYen : parseAmount(price);
    if (amount === null || amount === "invalid" || amount > 100_000_000) return setError("価格は0〜1億円の整数で入力してください");
    const input = { storeName: l.storeName, chainName: l.chainName, surveyedOn: today, condition: l.condition as never, priceYen: amount, note: "" };
    await run(
      "price",
      () => (l.source === "zukan" && l.dexNo ? addZukanPriceAction(profileId, l.dexNo, { cardName: l.cardName, setName: l.setName, cardNumber: l.cardNumber, rarity: l.rarity }, input) : l.source === "market" && l.cardId ? addMarketPriceAction(profileId, l.cardId, input) : Promise.resolve({ ok: false as const, error: "この記録は更新できません" })),
      `${yen(amount)}で記録しました`,
    );
  };
  const editHref = l.source === "zukan" ? `/zukan?edit=${l.id}` : `/market-memo?edit=${l.id}`;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent data-testid="history-detail" aria-describedby="history-detail-desc">
        <div className="px-4 pb-2">
          <SheetTitle className="flex flex-wrap items-center gap-x-2">
            <span className="min-w-0 truncate">{row.cardName}</span>
            <PackCode code={row.cardNumber} />
            {row.rarity && <span className="text-sm font-bold">{row.rarity}</span>}
          </SheetTitle>
          <SheetDescription id="history-detail-desc" asChild>
            <div className="text-xs">
              <PackName cardNumber={row.cardNumber} setName={row.setName} />
              <span className="mt-0.5 flex items-center gap-1.5">
                <RankBadge rank={row.condition} />
                {row.chainName} {row.storeName}
              </span>
            </div>
          </SheetDescription>
        </div>
        <SheetBody className="space-y-3 border-t pt-3">
          <dl className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg border p-1.5">
              <dt className="text-[11px] text-muted-foreground">最新の調査価格</dt>
              <dd className="text-base font-bold tabular-nums" data-testid="history-detail-price">
                {yen(row.latestPrice)}
              </dd>
            </div>
            <div className="rounded-lg border p-1.5">
              <dt className="text-[11px] text-muted-foreground">前回</dt>
              <dd className="text-sm font-bold tabular-nums">{row.previousPrice === null ? "—" : yen(row.previousPrice)}</dd>
              {row.diff !== null && (
                <dd className={cn("text-[11px] font-bold tabular-nums", row.diff > 0 ? "text-danger" : row.diff < 0 ? "text-success" : "text-muted-foreground")} data-testid="history-detail-change">
                  {row.diff > 0 ? `▲${row.diff.toLocaleString("ja-JP")}` : row.diff < 0 ? `▼${(-row.diff).toLocaleString("ja-JP")}` : "変動なし"}
                </dd>
              )}
            </div>
            <div className="rounded-lg border p-1.5">
              <dt className="text-[11px] text-muted-foreground">最終調査日</dt>
              <dd className="text-sm font-bold tabular-nums">{row.lastOn}</dd>
              <dd className={cn("text-[11px]", row.soldOut ? "font-bold text-danger" : "text-muted-foreground")}>{row.soldOut ? "完売" : "販売中"}</dd>
            </div>
          </dl>

          {/* 店頭での更新: 価格が変わらなければワンタップで「変更なし」の再調査を記録。変わっていれば新しい価格を入れる */}
          <section aria-label="この店の価格を更新" className="space-y-2 rounded-lg border p-2.5" data-testid="history-update">
            {historical && <p className="text-xs text-muted-foreground">選択した過去の価格: {l.surveyedOn} ・ {yen(l.priceYen)}</p>}
            <Button className="h-12 w-full text-sm" disabled={!!busy} onClick={() => void (historical ? addPrice(true) : run("same", () => recordEventAction(profileId, ref, "confirmed"), "価格の変更なしで再調査を記録しました"))} data-testid="history-same">
              {busy === "same" && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              現在価格で更新
              {!historical && row.soldOut && <span className="text-xs font-normal">（販売中に戻す）</span>}
            </Button>
            <div className="flex gap-2">
              <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="numeric" placeholder="新しい価格（円）" aria-label="新しい価格（円）" className="h-12 min-w-0 flex-1 rounded-md border bg-input px-2.5 text-sm" data-testid="history-new-price" />
              <Button variant="outline" className="h-12 shrink-0 px-3 text-sm" disabled={!!busy || !price.trim()} onClick={() => void addPrice()} data-testid="history-save-price">
                {busy === "price" && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                新価格で更新
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Button variant="outline" size="sm" className="min-h-10" disabled={!!busy || historical || row.soldOut} onClick={() => void run("sold", () => recordEventAction(profileId, ref, "sold_out"), "完売を記録しました")} data-testid="history-soldout">
                完売
              </Button>
              <Link href={editHref} className="inline-flex min-h-10 items-center text-xs text-info underline" data-testid="history-edit-link">
                記録を編集する
              </Link>
            </div>
            {done && (
              <p role="status" className="text-xs text-success" data-testid="history-done">
                {done}
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-danger" data-testid="history-error">
                {error}
              </p>
            )}
          </section>

          <section aria-label="価格の推移" data-testid="history-records">
            <h4 className="text-xs font-bold">価格の推移（{row.records.length}件）</h4>
            <p className="mb-1 text-[11px] text-muted-foreground">日付をタップすると、その記録を使えます。</p>
            <ul className="space-y-0.5 text-xs">
              {row.records.map((r: DailyRecord) => {
                const id = `${r.source}:${r.id}`;
                const selected = r.id === l.id && r.source === l.source;
                return (
                  <li key={id}>
                    <button type="button" disabled={!!busy} aria-pressed={selected} onClick={() => {
                      setSelectedId(id);
                      setError(null);
                      setDone(null);
                    }} className={cn("flex min-h-9 w-full items-center justify-between gap-2 rounded px-2 text-left", selected ? "bg-muted font-bold" : "hover:bg-muted/60")} data-testid="history-record-select">
                      <span className="tabular-nums">
                        {r.surveyedOn}
                        {r.lastConfirmedOn && r.lastConfirmedOn !== r.surveyedOn ? `（確認 ${r.lastConfirmedOn}）` : ""}
                      </span>
                      <span className="tabular-nums">
                        {yen(r.priceYen)}
                        {r.soldOut ? "（完売）" : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/**
 * 調査履歴（2026-12）: 系列・店舗を起点に、151図鑑・相場調査メモの両方の調査記録を確認・更新する。
 * 選んだ店舗（または系列全体）で過去に調査したカードを、カード×店舗×状態ランクごとに1行で出す（最新・前回の価格・変動・最終調査日・完売）。
 * 更新は既存の価格記録に追加する（専用のデータを作らない）。過去の記録・調査日時は残り、151図鑑・相場調査メモ・本日の調査結果にも反映される。
 */
export function SurveyHistoryView() {
  const { profile } = useApp();
  const [records, setRecords] = useState<DailyRecord[] | null>(null);
  const [today, setToday] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<SurveyTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [sort, setSort] = useState<HistorySort>("date");
  const [openKey, setOpenKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await loadSurveyHistoryAction();
    if (r.ok) {
      setRecords(r.data.records);
      setToday(r.data.today);
      setError(null);
    } else setError(r.error);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 表示時に読み込む（非同期で反映）
    void load();
    setTarget(readTarget());
  }, [load]);

  const options = useMemo(() => surveyStores(records ?? []), [records]);
  // 保存していた選択が、もう記録の無い系列・店舗なら選び直す
  const valid = target && options.some((c) => c.chainKey === target.chainKey && (target.storeKey === null || c.stores.some((s) => s.storeKey === target.storeKey))) ? target : null;
  const chain = valid ? options.find((c) => c.chainKey === valid.chainKey) : undefined;
  const store = valid?.storeKey !== null && valid ? chain?.stores.find((s) => s.storeKey === valid.storeKey) : undefined;
  const rows = useMemo(() => (valid && records ? sortHistory(surveyHistory(records, valid), sort) : []), [valid, records, sort]);
  const opened = openKey ? rows.find((r) => r.key === openKey) : undefined;
  const pick = (t: SurveyTarget) => {
    setTarget(t);
    writeTarget(t);
    setPicking(false);
  };

  if (error && !records)
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  if (!records)
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        <Loader2 className="mr-1 inline size-4 animate-spin" aria-hidden="true" />
        読み込み中…
      </p>
    );
  return (
    <div className="space-y-2" data-testid="survey-history">
      {!valid ? (
        <StorePicker options={options} value={null} onPick={pick} />
      ) : (
        <>
          <div className="sticky top-[var(--header-h)] z-20 -mx-3 -mt-1 space-y-1.5 border-b bg-background px-3 pb-1.5 pt-1 md:-mx-6 md:px-6" data-testid="history-toolbar">
            <button type="button" onClick={() => setPicking(true)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border bg-card px-3 text-left text-sm" aria-label="系列・店舗を選び直す" data-testid="history-target">
              <span className="min-w-0 truncate font-bold">
                {chain?.chainName}
                <span className="ml-1.5 font-normal">{store ? store.storeName : "系列全体"}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                {rows.length}件
                <ChevronDown className="size-4" aria-hidden="true" />
              </span>
            </button>
            <div role="radiogroup" aria-label="並び順" className="grid grid-cols-3 rounded-md border p-0.5 text-xs" data-testid="history-sort">
              {(Object.keys(HISTORY_SORT_LABEL) as HistorySort[]).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={sort === v} onClick={() => setSort(v)} className={cn("min-h-9 rounded", sort === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                  {HISTORY_SORT_LABEL[v]}
                </button>
              ))}
            </div>
          </div>
          <ul className="space-y-1.5" aria-label="調査したカード" data-testid="history-list">
            {rows.map((r) => (
              <HistoryItem key={r.key} row={r} chainWide={valid.storeKey === null} onOpen={() => setOpenKey(r.key)} />
            ))}
          </ul>
        </>
      )}
      {picking && (
        <Sheet open onOpenChange={(o) => !o && setPicking(false)}>
          <SheetContent data-testid="history-picker-sheet" aria-describedby="history-picker-desc">
            <div className="px-4 pb-2">
              <SheetTitle>系列・店舗を選択</SheetTitle>
              <SheetDescription id="history-picker-desc" className="sr-only">
                相場調査の記録がある系列・店舗から選びます
              </SheetDescription>
            </div>
            <SheetBody className="border-t pt-3">
              <StorePicker options={options} value={valid} onPick={pick} />
            </SheetBody>
          </SheetContent>
        </Sheet>
      )}
      {opened && <HistoryDetail row={opened} profileId={profile.id} today={today} onClose={() => setOpenKey(null)} onChanged={load} />}
    </div>
  );
}
