import { CandidatesView } from "@/components/candidates-view";
import type { CandidateView } from "@/components/auto-collect-view";
import { assessRow, importantChains } from "@/lib/collector/assess-row";
import { loadUserReviewCandidates, REVIEW_COLS, reviewCandidatesQuery } from "@/lib/server/collector/user-review-candidates";
import { NOT_INTERNAL_TEASER } from "@/lib/collector/teaser-filter";
import { conditionsFromRow } from "@/lib/server/collector/run";
import { loadAppData } from "@/lib/server/lottery-service";
import { proposalPreviewEnabled, proposalShadowViewEnabled } from "@/lib/server/proposals/flag";
import { candidateConfirmEnabled } from "@/lib/server/proposals/confirm";
import { draftOfOpportunities, opportunitiesOf, type OpportunityView } from "@/lib/server/proposals/candidate-view";
import { loadProposals } from "@/lib/server/proposals/store";
import { MuseHeldPanel } from "@/components/muse-held-panel";
import { listMuseHeld, museReviewEnabled } from "@/lib/server/muse-intake/resolve";
import { isSupabaseMode } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "抽選候補 | トレマネ" };
export const dynamic = "force-dynamic";

/**
 * 抽選候補（自動収集の確認待ち）。設定の「抽選情報の自動収集」と同じ候補（collection_candidates）を、抽選管理と同じカード形式で処理する。
 * 情報充実度・対応優先度は、表示のたびに保存済みの草稿と最新のマスターから再計算する（設定画面と同じ assessRow）。
 */
export default async function CandidatesPage({ searchParams }: { searchParams?: Promise<{ scope?: string }> }) {
  if (!isSupabaseMode) return <p className="text-sm text-muted-foreground">抽選候補はSupabaseモード（ログイン後）でのみ利用できます。</p>;
  const db = await createClient();
  const hh = await db.from("households").select("id").maybeSingle();
  if (!hh.data) return <p className="text-sm text-muted-foreground">世帯が見つかりません。</p>;
  const now = new Date();
  const shadowView = proposalShadowViewEnabled();
  const preview = proposalPreviewEnabled() || shadowView;
  const evalScope = preview && (await searchParams)?.scope === "eval";
  const [rev, settings, appData] = await Promise.all([
    (evalScope
      ? Promise.resolve(reviewCandidatesQuery(db).limit(500))
      : loadUserReviewCandidates(db, now, preview).then((data) => ({ data, error: null }))
    ).catch((error: unknown) => ({ data: null, error })),
    db.from("collection_settings").select("*").limit(1).maybeSingle(),
    loadAppData(db as never, hh.data.id).catch(() => null),
  ]);
  if (rev.error) return <p className="text-sm text-danger" role="alert">抽選候補を読み込めませんでした。通信を確認して、画面を再読み込みしてください。</p>;
  const important = appData ? importantChains(appData) : new Set<string>();
  const cond = settings.data ? conditionsFromRow(settings.data as unknown as Record<string, unknown>) : null;
  // 評価の範囲だけは、判定待ち・処理済みなどを従来どおり残す。
  const extra: typeof rev.data = [];
  if (evalScope) {
    const seen = new Set((rev.data ?? []).map((c) => c.id));
    const withProps = ((await db.from("registration_proposals").select("candidate_id").is("superseded_at", null).order("created_at", { ascending: false }).limit(300)).data ?? []).map((r) => r.candidate_id as string);
    const since = new Date(now.getTime() - 14 * 86_400_000).toISOString();
    const recent = ((await db.from("collection_candidates").select("id").neq("job_state", "review").gte("created_at", since).or(NOT_INTERNAL_TEASER).order("created_at", { ascending: false }).limit(200)).data ?? []).map((r) => r.id as string);
    const ids = [...new Set([...withProps, ...recent])].filter((id) => !seen.has(id)).slice(0, 400);
    for (let i = 0; i < ids.length; i += 100) extra.push(...(((await db.from("collection_candidates").select(REVIEW_COLS).in("id", ids.slice(i, i + 100))).data ?? []) as NonNullable<typeof rev.data>));
  }
  // 新方式の解析結果（登録案）。一覧・詳細・「確認・登録」の正式なデータ。停止: PROPOSAL_KILL（旧方式の下書きがあればそれを使う）
  const rowsAll = [...(rev.data ?? []), ...(extra ?? [])];
  const proposals = preview ? await loadProposals(db as never, rowsAll.map((c) => c.id)).catch(() => ({}) as Awaited<ReturnType<typeof loadProposals>>) : undefined;
  const candidates = rowsAll
    .map((c) => {
      const ps = proposals?.[c.id] ?? [];
      const allOps: OpportunityView[] = appData && ps.length ? opportunitiesOf({ draft: c.draft, reasons: (c.reasons ?? []) as string[], source_url: c.source_url }, ps, appData, now, !evalScope) : [];
      const ops = evalScope ? allOps : allOps.filter((o) => o.state !== "working");
      const draft = draftOfOpportunities(c.draft as object | null, ops);
      return { ...c, draft, opportunities: ops, assess: appData && cond && (ops.length > 0 || !preview) ? assessRow({ draft, due_at: c.due_at, source_url: c.source_url, memo_id: (c as { memo_id?: string | null }).memo_id } as never, appData, now, important, cond) : null };
    })
    // 抽選に結び付いた候補（更新の見込み）は、新方式が新しい機会として読み取ったものだけを出す
    .filter((c) => evalScope || !c.lottery_id || c.opportunities.some((o) => o.state === "open"));
  const visibleProposals = evalScope || !proposals ? proposals : Object.fromEntries(candidates.map((c) => {
    const ids = new Set(c.opportunities.map((o) => o.proposalId));
    return [c.id, (proposals[c.id] ?? []).filter((p) => ids.has(p.id))];
  }));
  // I5: Muse取込の保留・仮登録（既定OFF。軽い列・50件まで）
  const museRows = museReviewEnabled() ? await listMuseHeld(db as never, hh.data.id, 50).catch(() => []) : [];
  return <><MuseHeldPanel rows={museRows} /><CandidatesView candidates={candidates as unknown as CandidateView[]} proposals={visibleProposals} proposalPreview={preview} proposalShadow={shadowView} proposalConfirm={preview && candidateConfirmEnabled()} evalScope={evalScope} /></>;
}
