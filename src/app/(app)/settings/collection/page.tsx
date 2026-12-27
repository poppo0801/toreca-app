import { PageHeading } from "@/components/page-heading";
import { CollectionEngineCard } from "@/components/collection-engine-card";
import { resolveEffectiveEngine } from "@/lib/collector/engine-setting";
import { loadOpsStatus } from "@/lib/server/collector/engine-status";
import Link from "next/link";
import { Block, AutoCollectView, type CandidateView, type HealthView, type OpsView, type RunView, type SettingsView, type SourceView, type StatRow } from "@/components/auto-collect-view";
import { CollectionMaintenance } from "@/components/collection-maintenance";
import { EditRequestProvider } from "@/components/edit-request";
import { archiveCounts, archiveReasonOf, isArchived, isReevaluable } from "@/lib/collector/archive";
import { ManualReviewList } from "@/components/manual-review";
import { UserRulesList, type ExclusionLogView, type RuleView } from "@/components/user-rules-list";
import { chainAreaSets } from "@/lib/server/collector/user-rules-load";
import { ExclusionRules, HardSources, type ExclusionView, type HardSourceView } from "@/components/source-controls";
import { closedReviewIds } from "@/lib/server/collector/closed-ids";
import { loadManualGroups } from "@/lib/server/collector/manual-items";
import { assessRow, importantChains } from "@/lib/collector/assess-row";
import { slimDraft } from "@/lib/collector/slim-draft";
import { loadAppDataLite } from "@/lib/server/lottery-service";
import { computeMetrics } from "@/lib/collector/metrics";
import { summarizeTeasers, type TeaserRow } from "@/lib/collector/teaser-summary";
import { buildCostReport, type CandidateCostRow, type SearchStepRow } from "@/lib/collector/cost-report";
import type { AiLogRow } from "@/lib/ai-cost";
import { loadRunNotices } from "@/lib/server/collector/run-notices";
import { healthWarnings, jstDayString } from "@/lib/collector/queue";
import { nextSlotAt } from "@/lib/collector/schedule";
import { estimateCostJpy } from "@/lib/collector/x-posts";
import { monthBudget } from "@/lib/server/ai-budget";
import { conditionsFromRow, ensureCollectionDefaults } from "@/lib/server/collector/run";
import { isSupabaseMode } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "抽選情報の自動収集 | トレマネ" };
export const dynamic = "force-dynamic";

export default async function CollectionPage() {
  if (!isSupabaseMode) {
    return <p className="text-sm text-muted-foreground">自動収集はSupabaseモード（ログイン後）でのみ利用できます。</p>;
  }
  const db = await createClient();
  const hh = await db.from("households").select("id").maybeSingle();
  if (!hh.data) return <p className="text-sm text-muted-foreground">世帯が見つかりません。</p>;
  await ensureCollectionDefaults(db, hh.data.id);
  const now = new Date();
  const today = jstDayString(now);
  const monthStart = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit" }).format(now)}-01T00:00:00+09:00`).toISOString();
  const endOfToday = new Date(`${today}T23:59:59+09:00`).toISOString();
  const since30 = jstDayString(new Date(now.getTime() - 29 * 86400_000));
  const cols = "id,source_id,title,source_url,status,reasons,draft,lottery_id,fetched_at,job_state,kind,attempts,next_run_at,last_error,due_at,last_changed_at,memo_id";
  const cand = () => db.from("collection_candidates").select(cols).order("created_at", { ascending: false }).limit(100);
  const cnt = () => db.from("collection_candidates").select("id", { count: "exact", head: true });
  const [settings, sources, runs, products, monthRuns, newCount, lReview, lQueued, lReg, lEx, lDup, lFail, nReview, nQueued, nProc, nReg, nEx, nDup, nFail, oldest, failed24, lastCollect, lastWorker, running, stats, budget, dueToday, lastProgress] = await Promise.all([
    db.from("collection_settings").select("*").limit(1).maybeSingle(),
    db.from("collection_sources").select("*").order("created_at").order("name"),
    db.from("collection_runs").select("id,trigger,phase,status,started_at,finished_at,web_fetched,x_posts,x_calls,ai_calls,new_count,registered_count,error_count,processed_count,changed_count,skipped_count,stop_reason,summary").order("started_at", { ascending: false }).limit(10),
    db.from("products").select("id,official_name").is("archived_at", null).order("official_name").limit(1000),
    db.from("collection_runs").select("x_posts").gte("started_at", monthStart),
    db.from("lotteries").select("id", { count: "exact", head: true }).eq("is_new", true).eq("source_kind", "auto"),
    // 状態ごと。件数は一覧の表示件数ではなく全件の数
    cand().eq("job_state", "review"),
    cand().in("job_state", ["pending", "retry", "processing"]),
    cand().eq("status", "auto_registered"),
    cand().eq("job_state", "skipped"),
    cand().eq("status", "duplicate"),
    cand().eq("job_state", "failed"),
    cnt().eq("job_state", "review"),
    cnt().in("job_state", ["pending", "retry", "processing"]),
    cnt().eq("job_state", "processing"),
    cnt().eq("status", "auto_registered"),
    cnt().eq("job_state", "skipped"),
    cnt().eq("status", "duplicate"),
    cnt().eq("job_state", "failed"),
    db.from("collection_candidates").select("created_at").in("job_state", ["pending", "retry", "processing"]).order("created_at").limit(1).maybeSingle(),
    db.from("collection_candidates").select("id", { count: "exact", head: true }).in("job_state", ["failed", "retry"]).gte("started_at", new Date(now.getTime() - 86400_000).toISOString()),
    db.from("collection_runs").select("started_at,finished_at,status").eq("phase", "collect").eq("status", "done").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("collection_runs").select("started_at,finished_at,status,stop_reason").eq("phase", "worker").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("collection_runs").select("id", { count: "exact", head: true }).eq("status", "running"),
    db.from("collection_daily_stats").select("*").gte("day", since30).order("day", { ascending: false }),
    monthBudget(db),
    cnt().in("job_state", ["pending", "retry", "processing"]).gt("due_at", now.toISOString()).lte("due_at", endOfToday),
    db.from("collection_candidates").select("completed_at").not("completed_at", "is", null).order("completed_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  // 以降の取得は互いに依存しないので、1回の並列にまとめる（Stage 7R。以前は順番に待っていた）
  const hhId0 = hh.data.id;
  const [exRes, exInputRes, closedRes, metricRows, integrityRes, lastSched, manualGroups, exclusions, hardSources, runNotices, appData0] = await Promise.all([
    // 除外・重複の候補のアーカイブ（Stage 6G）: 通常の一覧・件数から隠す。削除はしない。草稿(draft)は巨大（1行約6KB）なので取得せず、再評価の可否に必要な「入力あり」のIDだけ別に取る
    db.from("collection_candidates").select("id,status,reasons,resolved_at").in("status", ["excluded", "duplicate"]).limit(3000),
    db.from("collection_candidates").select("id").in("status", ["excluded", "duplicate"]).not("draft->input", "is", null).limit(3000),
    closedReviewIds(db as never, now).catch(() => new Set<string>()),
    db.from("collection_candidates").select("status,job_state,created_at,completed_at,due_at,fail_kind,cost_jpy,ai_calls,triage,reasons").gte("created_at", new Date(now.getTime() - 30 * 86400_000).toISOString()).limit(3000),
    // 整合性チェック（Stage 6A）: AI解析の利用ログと日別統計の差、異常な予算予約、直近の定期収集の結果
    db.rpc("collection_integrity", { p_household: hhId0 }),
    db.from("collection_runs").select("started_at,result,sources_ok,sources_failed,items_found").not("slot_date", "is", null).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    loadManualGroups(db as never, now),
    db.from("collection_exclusions").select("id,scope,key,label,reason_code,reason_note,active,created_at,released_at").order("created_at", { ascending: false }).limit(200),
    db.from("collection_hard_sources").select("id,scope,key,label,service_host,fail_kind,fail_count,last_checked_at,alt_source,alt_success,alt_fail,needs_manual").order("last_checked_at", { ascending: false }).limit(100),
    db.auth.getUser().then((u) => loadRunNotices(db as never, u.data.user?.id ?? null, 6)),
    loadAppDataLite(db as never, hhId0).catch(() => null),
  ]);
  const exInputIds = new Set((exInputRes.data ?? []).map((r) => r.id));
  const exRows = (exRes.data ?? []).map((r) => ({ ...r, draft: exInputIds.has(r.id) ? { input: true } : null }));
  const archivable = exRows.map((r) => ({ status: r.status, reasons: r.reasons ?? [], resolved_at: r.resolved_at }));
  const archivedIds = new Set(exRows.filter((r, i) => isArchived(archivable[i], now)).map((r) => r.id));
  const archive = {
    ...archiveCounts(archivable, now),
    reevaluableIds: exRows.filter((r, i) => archivedIds.has(r.id) && isReevaluable(archiveReasonOf(archivable[i])) && Boolean((r.draft as { input?: unknown } | null)?.input)).map((r) => r.id),
  };
  // 応募受付が終了した確認待ちは通常の一覧・件数から外す（候補は削除しない）
  const closedIds = closedRes;
  const metrics = computeMetrics(metricRows.data ?? [], now);
  // 段階別の件数とAI・検索の費用（9H-3L）。既存の記録（候補・AI利用ログ・調査の記録）だけを集計する。調査の記録が無い環境（本番はマイグレーション未適用）は「未記録」
  const since30c = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const [costLogs, costSteps] = await Promise.all([
    db.from("ai_extraction_logs").select("created_at,kind,status,engine,model,input_tokens,output_tokens").gte("created_at", since30c).limit(5000),
    db.from("agent_investigation_steps").select("created_at,tool,cost_jpy").gte("created_at", since30c).limit(5000),
  ]);
  const costReport = buildCostReport({ candidates: (metricRows.data ?? []) as unknown as CandidateCostRow[], logs: (costLogs.data ?? []) as unknown as AiLogRow[], searchSteps: costSteps.error ? undefined : ((costSteps.data ?? []) as unknown as SearchStepRow[]), rate: budget.rate });
  // 9H-3N: 抽選予告の内部管理の状況（通常の候補・件数には含めない。管理・診断画面でだけ確認する）
  const teaserRows = await db.from("collection_candidates").select("created_at,draft").not("draft->tracking", "is", null).limit(300);
  const teaserSummary = summarizeTeasers((teaserRows.data ?? []) as unknown as TeaserRow[], new Date());
  const ig = integrityRes.data as { logs_2d?: number; stats_calls_2d?: number; abnormal_reservations?: number } | null;
  const runSummaries = runNotices.summaries;
  // 情報充実度（A〜E）・対応優先度は、表示のたびに保存済みの草稿と最新のマスターから再計算する（古いランクを残さない）
  const appData = appData0;
  const importantSet = appData ? importantChains(appData) : new Set<string>();
  const candidates = [lReview, lQueued, lReg, lEx, lDup, lFail]
    .flatMap((r) => r.data ?? [])
    .filter((c) => !archivedIds.has(c.id) && !closedIds.has(c.id))
    .map((c) => ({ ...c, draft: slimDraft(c.draft), assess: appData && c.job_state === "review" ? assessRow({ draft: c.draft, due_at: c.due_at, source_url: c.source_url, memo_id: (c as { memo_id?: string | null }).memo_id }, appData, now, importantSet, conditionsFromRow(settings.data as unknown as Record<string, unknown>)) : null }));
  const counts = { pending: Math.max(0, (nReview.count ?? 0) - closedIds.size), queued: nQueued.count ?? 0, auto_registered: nReg.count ?? 0, excluded: Math.max(0, (nEx.count ?? 0) - exRows.filter((r) => archivedIds.has(r.id) && r.status === "excluded").length), duplicate: Math.max(0, (nDup.count ?? 0) - exRows.filter((r) => archivedIds.has(r.id) && r.status === "duplicate").length), failed: nFail.count ?? 0 };
  const xPosts = (monthRuns.data ?? []).reduce((a, r) => a + r.x_posts, 0);
  // 設定を読み込めなかったときは、初期値で画面を作らない（初期値のまま保存して、既存の設定を上書きしないため）
  if (settings.error || !settings.data) return <p className="text-sm text-danger" role="alert">自動収集の設定を読み込めませんでした。通信を確認して、画面を再読み込みしてください（設定は変更されていません）。</p>;
  const st = settings.data;
  const srcs = (sources.data ?? []) as unknown as SourceView[];
  const statRows = (stats.data ?? []) as unknown as StatRow[];
  const todayRow = statRows.find((r) => r.day === today);
  const dailyUsed = todayRow?.ai_calls ?? 0;
  const lastWorkerAt = lastWorker.data?.started_at ? new Date(lastWorker.data.started_at) : null;
  const lastCollectAt = lastCollect.data?.started_at ? new Date(lastCollect.data.started_at) : null;
  const lastProgressAt = lastProgress.data?.completed_at ? new Date(lastProgress.data.completed_at) : null;
  const paused = Boolean(st.paused_until && new Date(st.paused_until) > now);
  const warnings = healthWarnings({
    now,
    workerEnabled: st.worker_enabled,
    queued: counts.queued,
    oldestQueuedAt: oldest.data?.created_at ? new Date(oldest.data.created_at) : null,
    lastWorkerAt,
    lastProgressAt,
    failedLast24h: failed24.count ?? 0,
    pausedReason: paused ? st.paused_reason : null,
    sources: srcs.map((s) => ({ name: s.name, enabled: s.enabled && s.kind === "web", lastSuccessAt: s.last_success_at ? new Date(s.last_success_at) : null, consecutiveFailures: s.consecutive_failures ?? 0 })),
    scheduleEnabled: st.schedule_enabled,
    lastCollectAt,
    budgetBlocked: budget.blocked,
    dueTodayQueued: dueToday.count ?? 0,
    integrity: ig ? { logs2d: ig.logs_2d ?? 0, statsCalls2d: ig.stats_calls_2d ?? 0, abnormalReservations: ig.abnormal_reservations ?? 0, logFailuresToday: (todayRow as { ai_log_failures?: number } | undefined)?.ai_log_failures ?? 0 } : undefined,
    lastScheduled: lastSched.data ? { at: new Date(lastSched.data.started_at), result: lastSched.data.result as "complete" | "partial" | "failed" | "empty" | null, sourcesOk: lastSched.data.sources_ok, sourcesFailed: lastSched.data.sources_failed, items: lastSched.data.items_found } : null,
  });
  const state: HealthView["state"] = (running.count ?? 0) > 0 ? "running" : paused ? "paused" : budget.blocked && counts.queued > 0 ? "budget" : counts.queued > 0 ? "waiting" : "ok";
  const health: HealthView = {
    state,
    warnings: warnings.map((w) => w.message),
    lastCollectAt: lastCollectAt?.toISOString() ?? null,
    lastWorkerAt: lastWorkerAt?.toISOString() ?? null,
    nextCollectAt: st.schedule_enabled ? nextSlotAt(now, [st.schedule_hour_jst, (st as { schedule_hour2_jst?: number | null }).schedule_hour2_jst]).toISOString() : null,
    processing: nProc.count ?? 0,
    pausedReason: paused ? st.paused_reason : null,
    workerDayUsed: dailyUsed,
  };
  const ops: OpsView = {
    todayDiscovered: (todayRow?.discovered_new ?? 0) + (todayRow?.discovered_initial ?? 0),
    todayDiscoveredInitial: todayRow?.discovered_initial ?? 0,
    todayAi: dailyUsed,
    todayRegistered: todayRow?.registered_new ?? 0,
    monthCostJpy: Math.round(budget.costJpy * 10) / 10,
    budgetJpy: budget.budgetJpy,
    rate: budget.rate,
    avgPerCallJpy: budget.avgPerCallJpy,
    monthCalls: budget.calls,
    budgetBlocked: budget.blocked,
    lastProgressAt: lastProgressAt?.toISOString() ?? null,
    dueTodayQueued: dueToday.count ?? 0,
  };
  // 除外ルール（抽選候補の除外で確定したもの）と除外の履歴。対象地域に店舗がある系列のルールは「適用されない」と示す
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い場合がある
  const anyDb = db as any;
  const [ruleRes, logRes] = await Promise.all([
    anyDb.from("collection_rules").select("id,kind,label,chain_id,chain_name,store_name,prefecture,city,keywords,note,active,created_at").order("created_at", { ascending: false }).limit(200),
    anyDb.from("collection_exclusion_log").select("id,candidate_id,reason_code,detail,rule_id,created_at").order("created_at", { ascending: false }).limit(20),
  ]);
  const areaSets = appData ? chainAreaSets(appData, conditionsFromRow(settings.data as unknown as Record<string, unknown>).prefectures) : null;
  const ruleViews: RuleView[] = ((ruleRes.error ? [] : ruleRes.data) ?? []).map((r: RuleView & { chain_id: string | null }) => ({ ...r, keywords: r.keywords ?? [], chainInArea: r.kind === "area_chain" && r.chain_id ? (areaSets?.chainsInArea.has(r.chain_id) ?? false) : undefined }));
  const logViews: ExclusionLogView[] = (logRes.error ? [] : logRes.data) ?? [];
  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/settings" className="underline">
          ← 設定
        </Link>
      </p>
      <PageHeading navId="settings" className="mb-3">抽選情報の自動収集</PageHeading>
      {await (async (householdIdForEngine: string) => {
        // 情報収集方式（9H-3Q）: 設定・最終実行の状況。読み込みに失敗しても画面全体は表示する（従来方式として扱う）
        const eo = await loadOpsStatus(db as never, householdIdForEngine).catch(() => null);
        const eff = resolveEffectiveEngine({ stored: eo?.stored, loadFailed: !eo || eo.loadFailed, toremaneEnv: process.env.TOREMANE_ENV, enabled: process.env.AUTONOMOUS_COLLECTION === "on" });
        return (
          <div className="mb-3">
            <CollectionEngineCard stored={eff.stored} note={eff.note} autonomousAvailable={process.env.TOREMANE_ENV === "local" || process.env.AUTONOMOUS_COLLECTION === "on"} runs={(eo?.runs ?? []) as never} />
          </div>
        );
      })(hh.data.id)}
      {/* 要手動確認（システムが解決できなかった案件）。優先収集メモとは別の一覧。ここから候補の編集フォームを直接開く */}
      <EditRequestProvider>
      <div className="mb-3">
        <ManualReviewList groups={manualGroups} />
      </div>
      <AutoCollectView
        settings={st as unknown as SettingsView}
        sources={srcs}
        candidates={candidates as unknown as CandidateView[]}
        counts={counts}
        health={health}
        metrics={metrics}
        cost={costReport}
        teasers={teaserSummary}
        runSummaries={runSummaries}
        ops={ops}
        stats={statRows}
        runs={(runs.data ?? []) as unknown as RunView[]}
        products={(products.data ?? []).map((p) => ({ id: p.id, name: p.official_name }))}
        xConfigured={Boolean(process.env.X_BEARER_TOKEN?.trim())}
        aiConfigured={Boolean(process.env.ANTHROPIC_API_KEY?.trim()) || process.env.AI_PROVIDER === "mock"}
        usage={{ xPosts, xCostJpy: estimateCostJpy(xPosts), aiCalls: budget.calls, newAuto: newCount.count ?? 0 }}
      />
      </EditRequestProvider>
      <div className="mt-3 space-y-3">
        <CollectionMaintenance review={Math.max(0, (nReview.count ?? 0) - closedIds.size)} archive={archive} />
        <Block no="⑤" title="収集元の管理" testId="sources" summary={`除外${(exclusions.data ?? []).filter((r) => r.active).length + ruleViews.filter((r) => r.active).length}件・取得困難${(hardSources.data ?? []).length}件`}>
          <div className="space-y-2">
            <p className="text-xs font-medium">除外ルール（抽選候補の除外から作成）</p>
            <UserRulesList rules={ruleViews} log={logViews} />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium">除外中の収集元</p>
            <ExclusionRules rules={(exclusions.data ?? []) as unknown as ExclusionView[]} />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium">取得が難しい収集元（記録）</p>
            <HardSources rows={(hardSources.data ?? []) as unknown as HardSourceView[]} />
          </div>
        </Block>
      </div>
    </>
  );
}
