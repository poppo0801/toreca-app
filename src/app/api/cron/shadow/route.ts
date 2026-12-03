import { createClient } from "@supabase/supabase-js";
import { after, NextResponse, type NextRequest } from "next/server";
import { isAuthorizedCron } from "@/lib/server/cron-auth";
import type { Db } from "@/lib/server/lottery-service";
import { shadowApiKey, shadowWorkerPermission } from "@/lib/server/shadow/allow";
import { fetchXImage } from "@/lib/server/collector/x-client";
import { verifyImageReadings } from "@/lib/server/shadow/image-verifier";
import { makeWebSearchProvider } from "@/lib/judgment/xsource/web-search-provider";
import { runShadowProposalJob, runTriageJob } from "@/lib/server/shadow/proposal-job";
import { makeAnthropicTriage } from "@/lib/judgment/xsource/triage";
import { makeAnthropicFinalizer } from "@/lib/judgment/xsource/finalize";
import { runShadowWorker } from "@/lib/server/shadow/worker";

export const dynamic = "force-dynamic";
// AUTONOMY_RESTORATION: 1回の実行の外枠（関数の時間枠）。調査の締切ではない（間に合わない項目は次の実行で再開する）
export const maxDuration = 300;

/**
 * 新AIシャドーの非同期ワーカーの入口（Stage 10K）。Supabase Cron が `Authorization: Bearer $CRON_SECRET` 付きで呼ぶ。**既定では何もしない**:
 * 独立した許可（SHADOW_WORKER=on。本番ではさらに SHADOW_WORKER_PRODUCTION_APPROVED=yes）・DB設定 enabled・シャドー専用キー（SHADOW_ANTHROPIC_API_KEY）が全て揃ったときだけ動く。
 * 通常収集（/api/cron/collect）とは別の関数で、旧方式のテーブルには書かない。応答は件数・状態だけ（原文・ID・URLを含まない）。
 * この Stage では本番へ配備・有効化しない。
 */
async function handle(req: NextRequest) {
  if (!isAuthorizedCron(req.headers.get("authorization"), process.env.CRON_SECRET)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const perm = shadowWorkerPermission();
  if (!perm.allowed) return NextResponse.json({ ok: true, ran: false, reason: perm.reason });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "server not configured" }, { status: 500 });
  if (!perm.hasKey) return NextResponse.json({ ok: true, ran: false, reason: "no_shadow_key" });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db;
  const [{ default: Anthropic }, { AnthropicJudgmentModel }, { makeAnthropicTranscriber }, { makeAnthropicListModel }, { CallBudget, withCallBudgetTranscriber }] = await Promise.all([import("@anthropic-ai/sdk"), import("@/lib/judgment/anthropic-model"), import("@/lib/judgment/image-transcriber"), import("@/lib/judgment/list-model"), import("@/lib/judgment/call-budget")]);
  const client = new Anthropic({ apiKey: shadowApiKey()!.key, maxRetries: 0 });
  const model = new AnthropicJudgmentModel(client, {});
  // 画像根拠の検証（元画像の独立した書き起こしとの照合）。取得は既存の部品（pbs.twimg.com のみ・https・リダイレクト禁止）。シャドー専用キーで、画像1枚につき最大1回
  // 1回の実行のハード上限（回数・費用）。判断の再試行・再評価・画像の書き起こし・一覧の項目判断をすべて合算して数える
  const callBudget = new CallBudget({ maxCalls: 200, maxCostJpy: 60 }); // 呼び出しの回数は暴走防止の外枠（AUTONOMY_RESTORATION で 60→200。思考つきの調査は1候補で数十回になりうる。費用はDBの予算と1件の上限が縛る） // 1実行の上限。日次60円・1件25円の承認（2026-11-26）に合わせる（実際の上限はDBの設定が先に効く）
  const imageVerify = (a: Parameters<typeof verifyImageReadings>[1]) => verifyImageReadings({ db, fetchImage: fetchXImage, transcribe: withCallBudgetTranscriber(makeAnthropicTranscriber(client), callBudget) }, a);
  // Phase 3: 本番シャドーの登録案ジョブ。PROPOSAL_PROD_PREVIEW=on のときだけ（既定OFF）。以降の本番ゲート（承認スイッチ・世帯の許可リスト・専用予算・停止）は runShadowProposalJob が毎ジョブ確認する
  const proposalMode = ["on", "1", "yes"].includes(process.env.PROPOSAL_PROD_PREVIEW ?? "");
  // 2026-12: 一次判定（元投稿だけを読む安価な判断。対象外の除外・調査の深さ・締切）。停止: 環境変数 SHADOW_TRIAGE=off（従来どおり全てを深い調査へ）
  const triageAi = process.env.SHADOW_TRIAGE === "off" ? undefined : makeAnthropicTriage(client as never);
  const proposalJob = proposalMode ? (a: Parameters<NonNullable<Parameters<typeof runShadowWorker>[0]["proposalJob"]>>[0]) => runShadowProposalJob({ db, ...a, client: client as never, runBudget: callBudget, searchProvider: makeWebSearchProvider(client as never, "claude-haiku-5-5"), ...(triageAi ? { triageAi } : {}) }) : undefined;
  const triageJob = proposalMode && triageAi ? (a: Parameters<NonNullable<Parameters<typeof runShadowWorker>[0]["triageJob"]>>[0]) => runTriageJob({ db, ...a, ai: triageAi }) : undefined;
  // 2026-12: 登録内容の最終判断（系列・店舗・商品・照合を別々に決める）。停止: 環境変数 SHADOW_FINALIZE=off（確定待ちのまま候補に残る）
  const startedMs = Date.now();
  const work = async () => {
    // NEW_AI_LAUNCH: 新方式の自動の確定（判断の主体が新方式・自動登録 ON のときだけ動く。それ以外は何もしない）
    const { makeAutoApplyHooks } = await import("@/lib/server/proposals/auto-apply-hooks");
    const result = await runShadowWorker({ db, model, ...(proposalJob ? { proposalJob, autoApply: makeAutoApplyHooks(db, process.env.SHADOW_FINALIZE === "off" ? undefined : { ai: makeAnthropicFinalizer(client as never), deadlineMs: startedMs + 285_000 }), ...(triageJob ? { triageJob } : {}) } : {}), imageVerify, listModel: makeAnthropicListModel(client), callBudget, workerId: `cron-${crypto.randomUUID().slice(0, 8)}`, limit: 6, timeBudgetMs: 280_000, ...(proposalJob ? { perJobTimeoutMs: 150_000 } : {}) });
    // 保持期限の掃除（期限を過ぎた記録・終了済みジョブ）。失敗しても本処理には影響しない
    await (db as unknown as { rpc: (n: string) => PromiseLike<unknown> }).rpc("shadow_purge").then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  // AUTONOMY_RESTORATION: 呼び出し元（DBの cron）は応答を120秒で待ち切る。調査は関数の時間枠（300秒）いっぱいまで続けるため、
  // 呼び出しには受け付けたことだけをすぐ返し、処理は応答のあと（after）に続ける。結果は実行台帳（shadow_judgments・shadow_jobs）に残る
  if (req.nextUrl.searchParams.get("wait") === "1") return NextResponse.json({ ok: true, ran: true, ...(await work()), apiCalls: callBudget.summary() }); // 手動の確認用（応答を待つ）
  after(() => work().then(() => undefined, () => undefined));
  return NextResponse.json({ ok: true, ran: true, accepted: true }, { status: 202 });
}

export const GET = handle;
export const POST = handle;
