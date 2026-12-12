"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTabSwipe } from "@/components/use-tab-swipe";
import { adjacentTab } from "@/lib/tab-swipe";
import { loadIncompleteAction } from "@/app/(app)/market-memo/master-actions";
import { MarketDailyView } from "@/components/market-daily-view";
import { MarketMemoView } from "@/components/market-memo-view";
import { SurveyHistoryView } from "@/components/survey-history-view";
import { PageHeading } from "@/components/page-heading";
import { ZukanView } from "@/components/zukan-view";
import { IS_SUPABASE_MODE } from "@/lib/data-source";
import { marketSortHeading, type MarketSort } from "@/lib/zukan/zukan";

const MARKET_PAGES = ["/market-memo/daily", "/market-memo", "/market-memo/history"] as const;
type MarketPath = (typeof MARKET_PAGES)[number];

function useMarketPageSwipe(current: MarketPath) {
  const router = useRouter();
  useTabSwipe(IS_SUPABASE_MODE, (dir) => {
    const next = adjacentTab(MARKET_PAGES, current, dir);
    if (next) router.push(next);
  });
}

/** 151図鑑・相場調査メモのページ本体。保存先のあるモード（Supabase）でだけ使える */
/** 日別の調査結果（151図鑑・相場調査メモの記録を統合）への入口。両方の画面の見出しの右側に、コンパクトに置く */
function DailyLink() {
  return (
    <Link href="/market-memo/daily" className="inline-flex min-h-8 shrink-0 items-center whitespace-nowrap text-xs font-medium text-info" data-testid="daily-link">
      本日の調査結果 ›
    </Link>
  );
}

/** 番号・収録セット・レアが未入力のカードがあるときだけ出す「未入力の確認」への入口（件数つき・小さく） */
function IncompleteLink() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    void loadIncompleteAction()
      .then((r) => live && r.ok && setN(r.cards.length))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (n === 0) return null;
  return (
    <Link href="/market-memo/review" className="inline-flex min-h-8 shrink-0 items-center whitespace-nowrap text-xs font-medium text-warn" data-testid="review-link">
      未入力 {n}件 ›
    </Link>
  );
}

/** 調査履歴（2026-12）: 系列・店舗を起点に、151図鑑・相場調査メモの調査記録を確認・更新する */
export function MarketHistoryPage() {
  useMarketPageSwipe("/market-memo/history");
  return (
    <>
      <div className="mb-1 flex items-center justify-between gap-2">
        <PageHeading navId="market-memo">調査履歴</PageHeading>
        <Link href="/market-memo" className="inline-flex min-h-8 shrink-0 items-center whitespace-nowrap text-xs font-medium text-info" data-testid="history-back">
          ‹ 相場調査メモ
        </Link>
      </div>
      {IS_SUPABASE_MODE ? <SurveyHistoryView /> : NEEDS_LOGIN}
    </>
  );
}

export function MarketDailyPage() {
  useMarketPageSwipe("/market-memo/daily");
  return IS_SUPABASE_MODE ? <MarketDailyView /> : NEEDS_LOGIN;
}

const NEEDS_LOGIN = <p className="text-sm text-muted-foreground">この機能はSupabaseモード（ログイン後）でのみ利用できます。</p>;

export function ZukanPage() {
  return (
    <>
      <div className="mb-1 flex items-center justify-between gap-2">
        <PageHeading navId="zukan">151図鑑</PageHeading>
        {IS_SUPABASE_MODE && (
          <span className="flex min-w-0 items-center gap-2">
            <IncompleteLink />
            <DailyLink />
          </span>
        )}
      </div>
      {/* ?edit=（日別の調査結果からの編集）を読むため、Suspense で包む */}
      {IS_SUPABASE_MODE ? (
        <Suspense fallback={null}>
          <ZukanView />
        </Suspense>
      ) : (
        NEEDS_LOGIN
      )}
    </>
  );
}

export function MarketMemoPage() {
  useMarketPageSwipe("/market-memo");
  const [sort, setSort] = useState<MarketSort>("new");
  return (
    <>
      {/* 見出しの右に、現在の並び順を小さく表示（並び替えのたびに即時更新） */}
      <div className="mb-1 flex items-center justify-between gap-2">
        <PageHeading navId="market-memo">相場調査メモ</PageHeading>
        {IS_SUPABASE_MODE && (
          <span className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-[11px] text-muted-foreground" data-testid="market-sort-heading" aria-live="polite">
              {marketSortHeading(sort)}
            </span>
            <IncompleteLink />
            <DailyLink />
          </span>
        )}
      </div>
      {IS_SUPABASE_MODE ? (
        <Suspense fallback={null}>
          <MarketMemoView onSortChange={setSort} />
        </Suspense>
      ) : (
        NEEDS_LOGIN
      )}
    </>
  );
}
