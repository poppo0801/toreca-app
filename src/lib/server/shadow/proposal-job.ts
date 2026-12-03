/**
 * 本番シャドーの登録案ジョブ（Phase 3）。既存のシャドー・ワーカー（リース式キュー・停止スイッチ・日次/月次/1件の上限）の1ジョブとして、
 * 収集済みの候補（現行方式が保存した原文・リンク先ページ）から、新AIの調査・判断・検証を通した「登録案」を作り、registration_proposals（独立領域）にだけ保存する。
 *  - 抽選の本登録・更新・削除・自動応募・通知・既存履歴には一切書かない。候補・現行の抽出結果は読むだけ（現行方式を正解とみなさない。差は画面で並べて見る）。
 *  - 本番の多重ゲート（prod-gate.ts: 本番環境・2つのスイッチ・停止なし・DB設定・世帯の許可リスト・専用予算・専用キー）が allowed のときだけ許可証を発行し、無ければ1回もAIを呼ばない。
 *  - 入力は**収集時に保存したデータだけ**（検索・実取得・画像の実解析は持たない。同じ入力で現行と比べるため、また外部への新たな接続面を増やさないため）。外部本文は命令ではなくデータとして扱う（調査ルールの共通部）。
 *  - 評価の基準時刻は**収集時刻**（保存した取得時刻）に固定する。実行が遅れても、現行の収集時点と同じ時刻の基準で締切・終了を判断する（実行日で「終了」と誤判定しない）。
 *  - 費用: 1ジョブの上限（残額・1件上限の小さい方）を CallBudget に渡し、実行全体の CallBudget に合算する。出力・原文は記録せず、件数・費用・理由コードだけを返す。
 */
import { absorbBudget, CallBudget } from "@/lib/judgment/call-budget";
import type { Db } from "@/lib/server/lottery-service";
import { evidenceFromLastGood } from "@/lib/collector/evidence";
import { MODEL_PRICES } from "@/lib/ai-cost";
import { preflightRun, worstCaseCallJpy } from "@/lib/judgment/xsource/cost-preflight";
import { makeAnthropicRegistrationJudge, makeAnthropicResearchAgent, OUTPUT_MAX_TOKENS, type AiDiagnostic } from "@/lib/judgment/xsource/research-ai";
import { makeAnthropicIdentityJudge } from "@/lib/judgment/xsource/opportunity-identity";
import type { ResearchLimits } from "@/lib/judgment/xsource/research-loop";
import { prefetchSourcePage } from "@/lib/server/proposals/source-prefetch";
import { makeSearchTool, type SearchProviderLike } from "@/lib/judgment/xsource/research-search";
import { makeShadowLivePublicFetch, shadowLiveFetchAllowed, type LiveRecord } from "@/lib/judgment/xsource/live-fetch";
import { makeRealVisionClient, worstCaseVisionCallJpy } from "@/lib/judgment/xsource/vision-real";
import { markShadowTool } from "@/lib/judgment/xsource/shadow-tool-mark";
import { fetchPublicImage } from "@/lib/server/images/image-fetch";
import { splitPublicImage } from "@/lib/server/images/split-adapter";
import { assembleGenerateDeps, basisClock, researchLimits, toolReport, type PipelineTools, type ToolReport } from "@/lib/server/proposals/pipeline";
import { generateProposalsForCandidate, type CandidateRow } from "@/lib/server/proposals/generate";
import { productionPreviewPermission } from "@/lib/server/proposals/prod-gate";
import { shadowApiKey } from "./allow";
import { issueProductionShadowTicket } from "@/lib/server/proposals/real-gate";
import type { TriageAi, TriageEffort } from "@/lib/judgment/xsource/triage";
import { itemsToEscalate, readStoredTriage, saveEscalation, triageCandidate, type StoredTriage, type TriageOutcome } from "./triage-job";

type Env = Record<string, string | undefined>;
type Client = Parameters<typeof makeAnthropicResearchAgent>[0];

/** 他の機能が使うAPIキー（名前に ANTHROPIC と KEY を含む／フォールバックキー。専用キー自身は除く）。値は比較にだけ使い、記録しない。名前を個別に列挙しない（新しい機能のキーも自動で共用検出の対象になる） */
const otherKeyValues = (env: Env): string[] => Object.entries(env).filter(([k, v]) => !!v && k !== "SHADOW_ANTHROPIC_API_KEY" && /(ANTHROPIC.*KEY|FALLBACK_KEY)/.test(k)).map(([, v]) => v as string).filter((v) => v !== env.SHADOW_ANTHROPIC_API_KEY);

/** 調査の上限。評価入口（real-run）と同じ共通値（pipeline.ts）。違いは1実行の経過時間（Vercelの制限に合わせて60秒）と、検索を渡さないこと（1件¥3の枠に検索の予約が収まらない）だけ */
/** 検索を渡すときの最悪費用（円）: 検索1回 ≒ ¥1.5（1,000回$10）＋結果を読むトークン。1件の上限（¥10）に収まるときだけ検索を渡す */
export const SHADOW_SEARCH_WORST_JPY = 3.7;
/** 適応型判断で、検証済みの登録・除外から上位モデルで監査する割合（保留だけを見る偏りを防ぐ。候補ごとに固定の抽出） */
export const SHADOW_AUDIT_RATE = 0.2;
/** 判断（既定・上位とも）の推論の度合い（PRODUCTION_PARITY の比較で決める。評価入口と同じ値を使う） */
export const SHADOW_JUDGE_EFFORT: import("@/lib/judgment/xsource/research-ai").AiEffort = "low";
/**
 * 思考（利用者承認 2026-11-27）。調査・既定の判断・上位の調査と判断は、effort medium＋適応型の思考。停止: 環境変数 SHADOW_THINKING=off。
 * AUTONOMY_RESTORATION（V22）: 以前の「ジョブ開始から35秒を過ぎた呼び出しは思考しない」時間窓（後半の項目・判断だけ思考を削る設計）は撤廃した。
 * 関数の時間枠は、呼び出しの待ち時間を実行の終わりに合わせることと、間に合わない項目を次の実行へ回す（再開）ことで守る
 */
export const SHADOW_THINKING_EFFORT: import("@/lib/judgment/xsource/research-ai").AiEffort = "medium";
export const shadowThinkingEnabled = (env: Record<string, string | undefined> = process.env): boolean => env.SHADOW_THINKING !== "off";
/** 1候補の再開の上限（暴走防止）。これを超えたら未完了の項目を残したまま完了にする（理由を記録） */
export const SHADOW_MAX_RESUMES = 8;
export { RESEARCH_WINDOW_MS as SHADOW_RESEARCH_WINDOW_MS } from "@/lib/server/proposals/pipeline";
/** 判断の呼び出し1回の予約（円）。調査用の既定（¥0.6）か、判断モデルの実測に近い想定（入力9,000・出力1,500トークン）の大きい方 */
export const judgeReserveFor = (model: string): number => Math.max(0.6, Math.round(worstCaseCallJpy(model, 9_000, 1_500) * 100) / 100);
/** maxSearches: 検索の回数（既定1。PRODUCTION_PARITY で比較。評価と本番で同じ値を使う） */
export const shadowProposalLimits = (search: boolean, judgeModel?: string, maxSearches?: number): ResearchLimits => researchLimits({ search, searchReserveJpy: SHADOW_SEARCH_WORST_JPY, ...(judgeModel ? { judgeReserveJpy: judgeReserveFor(judgeModel) } : {}), ...(search && maxSearches ? { maxSearches } : {}) });
export const SHADOW_PROPOSAL_LIMITS: ResearchLimits = shadowProposalLimits(false);


export interface ProposalJobSettings {
  enabled: boolean;
  daily_budget_jpy: number;
  per_case_cap_jpy: number;
  /** 登録判断だけのモデル（DBの設定。NULL=調査と同じ）。料金が分かるモデルだけ採用する */
  judge_model?: string | null;
  /** single=judge_model（無ければ調査と同じ）の1段／adaptive=調査と同じモデルで判断し、必要なときだけ judge_model で判断し直す（ADAPTIVE_REVIEW） */
  judge_mode?: string | null;
}

/** 実行の痕跡（件数・ホスト名・理由コードだけ。URL全体・原文・秘密を含めない） */
export interface ProposalTrace {
  tools: ToolReport;
  /** 実取得の試行（ホスト・結果の種類）。取得失敗・robots・ログイン必須などを「調査不能」とひとまとめにしない */
  fetches: { host: string; outcome: string }[];
  /** 項目ごとの調査の終了理由・取得元URLの状態・読んだページ数・ターン数 */
  endReasons: Record<string, number>;
  urlStatuses: Record<string, number>;
  pages: number;
  turns: number;
  images?: Record<string, number>;
  /** 取得元ページの事前取得（none=取得元なし／saved_recent=24時間以内に保存済み／stored=今回保存／failed:理由）。AIの費用は掛からない */
  prefetch?: string;
}

/**
 * 1試行の項目ごとの要約（INTENSIVE_EVALUATION §1: 同じ入力・同じ結果の版は保存を省略するため、全試行の判断・採用・証拠の版・費用を実行台帳から追えるようにする）。
 * 原文・値・URLは含めない（判断・検証・段・入力のハッシュ・ページの内容ハッシュの先頭・費用・ターン数・終了理由だけ）。実行台帳の行の大きさ（8,000バイト）に収まるよう切り詰める。
 */
export interface TrialItem {
  k: string;
  d: string;
  v: boolean;
  ih: string;
  /** 判断の段（モデル・理由・判断・検証・採用） */
  t: { s: string; m: string | null; r: string | null; d: string; v: boolean; a?: boolean }[];
  /** 登録・除外の根拠に使ったページの内容（ホスト）。証拠の版の追跡 */
  p: string[];
  c: number | null;
  n: number;
  e: string;
  /** 観察（原文に引用）として値を出した項目名 */
  o: string[];
}
export function trialItems(records: readonly { proposalKey: string; decision: string; verified: boolean; inputHash: string; judgeTrail?: { stage: string; model: string | null; reason: string | null; decision: string; verified: boolean; adopted?: boolean }[]; pages: { host: string }[]; costJpy: number | null; turns: number; endReason: string; fields: Record<string, { basis: string; value: string | null }> }[]): TrialItem[] {
  // 行の大きさの都合で6件までに絞るとき、失敗・未検証・登録・除外を先に残す（PRODUCTION_PARITY: 先頭6件だけでは、7件目以降の重要な失敗が台帳から消えていた。件数の内訳は record.decisions に全件ある）
  const pri = (r: (typeof records)[number]): number => (r.decision === "none" ? 0 : !r.verified ? 1 : r.decision === "register" || r.decision === "exclude" ? 2 : 3);
  const kept = records.map((r, i) => ({ r, i })).sort((a, b) => pri(a.r) - pri(b.r) || a.i - b.i).slice(0, 6).sort((a, b) => a.i - b.i).map((x) => x.r);
  return kept.map((r) => ({ k: r.proposalKey.slice(0, 12), d: r.decision, v: r.verified, ih: r.inputHash.slice(0, 12), t: (r.judgeTrail ?? []).slice(0, 3).map((s) => ({ s: s.stage, m: s.model ? s.model.replace(/^claude-/, "").slice(0, 16) : null, r: s.reason ? s.reason.slice(0, 24) : null, d: s.decision, v: s.verified, ...(s.adopted !== undefined ? { a: s.adopted } : {}) })), p: r.pages.slice(0, 4).map((p) => p.host.slice(0, 40)), c: r.costJpy === null ? null : Math.round(r.costJpy * 1000) / 1000, n: r.turns, e: r.endReason.slice(0, 20), o: Object.entries(r.fields).filter(([k, f]) => !k.startsWith("_") && f.basis === "observed" && f.value).map(([k]) => k.slice(0, 24)).slice(0, 24) }));
}

/**
 * 一次判定で決めた深さごとの調査の資源（2026-12）。どの深さで調べるかはAIが一次判定で決める（固定の規則で決めない）。
 * 各段の中でも、調査AIは十分なら早く終える。確定に至らなければ1段深くして調べ直す（itemsToEscalate）。
 *  - quick: 元投稿でほぼ分かる・既存の再掲の見込み。思考なし・短い調査（取得3回まで）・検索と画像解析なし（足りなければ standard へ上げる）
 *  - standard: リンク先・画像を読む必要がある。思考あり（利用者承認の medium）・取得6回まで・検索も使える（使うかはAIが決める。予算に収まるときだけ）・画像2枚まで
 *  - deep: 複雑・矛盾・二次情報。従来の全ての資源（思考・取得8回・検索・画像・上位モデル）
 */
export function depthPlan(effort: TriageEffort, base: ResearchLimits): { limits: ResearchLimits; think: boolean; search: boolean; vision: boolean; upper: boolean } {
  if (effort === "quick") return { limits: { ...base, maxTurns: 3, maxFetches: 3, maxRevisions: 1, maxReads: 6, maxSearches: 0 }, think: false, search: false, vision: false, upper: false };
  if (effort === "standard") return { limits: { ...base, maxTurns: 6, maxFetches: 6 }, think: true, search: true, vision: true, upper: false };
  return { limits: base, think: true, search: true, vision: true, upper: true };
}

/** 本番の多重ゲート（一次判定と調査の共通）。許可されなければ理由を返す（AIは呼ばない） */
export function productionGate(env: Env, householdId: string, settings: ProposalJobSettings, spentTodayJpy: number): { ok: true } | { ok: false; reason: string } {
  const k = shadowApiKey(env);
  const decision = productionPreviewPermission({
    env: { ...env, PROPOSAL_DAILY_BUDGET_JPY: String(settings.daily_budget_jpy), PROPOSAL_ANTHROPIC_API_KEY: k?.key },
    householdId,
    settings: { enabled: settings.enabled, kill: false },
    usage: { todayJpy: spentTodayJpy },
    otherKeys: k?.source === "dedicated" ? otherKeyValues(env) : [],
  });
  return decision.allowed ? { ok: true } : { ok: false, reason: `gate:${decision.reasons[0] ?? "denied"}` };
}

/**
 * 一次判定だけを行う（ワーカーの実行の最初に、待ちの候補をまとめて判定する。詳しい調査の前に対象外を除き、締切と深さを決める）。
 * 本番のゲート・予算（呼び出し側の残額）を通ったときだけAIを呼ぶ。
 */
export async function runTriageJob(a: { db: Db; householdId: string; candidate: CandidateRow; evidenceHash: string; settings: ProposalJobSettings; spentTodayJpy: number; remainingJpy: number; ai: TriageAi; env?: Env; now?: () => Date }): Promise<TriageOutcome | { outcome: "gate"; reason: string; costJpy: 0; triage: null }> {
  const env = a.env ?? process.env;
  const g = productionGate(env, a.householdId, a.settings, a.spentTodayJpy);
  if (!g.ok) return { outcome: "gate", reason: g.reason, costJpy: 0, triage: null };
  return triageCandidate({ db: a.db, householdId: a.householdId, candidate: a.candidate, evidenceHash: a.evidenceHash, ai: a.ai, remainingJpy: Math.min(a.remainingJpy, a.settings.per_case_cap_jpy), env, ...(a.now ? { now: a.now } : {}) });
}

export type ProposalJobResult =
  | { ok: true; fatal?: "auth_error" | "rate_limited"; status: "accepted" | "partial" | "error"; /** 一次判定で決めた深さ・深くして調べ直す項目 */ effort?: TriageEffort; escalated?: number[]; proposals: number; inserted: number; costJpy: number; stopped: boolean; diagnostics: Record<string, number>; revisions: { rounds: number; verified: number; held: number }; basisAt: string | null; decisions: Record<string, number>; trace: ProposalTrace; items: TrialItem[]; /** 再開用（AUTONOMY_RESTORATION）: この実行で調べた項目・まだ調べていない項目・項目の総数 */ doneItems?: number[]; pendingItems?: number[]; totalItems?: number; /** F1: 調査途中で中断した項目（未着手とは別） */ interruptedItems?: number[] }
  | { ok: false; reason: string; fatal?: "auth_error" | "rate_limited"; /** 失敗でも、すでにかかった費用（円）。記録して予算から差し引く */ costJpy?: number; trace?: ProposalTrace };

/**
 * この実行で1候補に使える額（F2）。1候補の承認額（再開をまたいだ合算）・日次/月次/通算の残額・実行全体の残りを区別して理由を返す。
 * budget_per_case_exhausted: 候補の承認額を使い切った（完了扱い。未完了の項目は記録に残る）／budget: 日次などの残額が無い（翌日に再開）／budget_run: この実行の枠が無い（少し後に再開）
 */
export function caseBudget(a: { perCaseCapJpy: number; spentOnJobJpy: number; remainingJpy: number; runLeftJpy: number }): { ok: true; capJpy: number } | { ok: false; reason: "budget_per_case_exhausted" | "budget" | "budget_run" } {
  const caseLeft = a.perCaseCapJpy - a.spentOnJobJpy;
  if (!(caseLeft > 0.5)) return { ok: false, reason: "budget_per_case_exhausted" };
  if (!(a.remainingJpy > 0.5)) return { ok: false, reason: "budget" };
  if (!(a.runLeftJpy > 0.5)) return { ok: false, reason: "budget_run" };
  return { ok: true, capJpy: Math.min(caseLeft, a.remainingJpy, a.runLeftJpy) };
}

const classify = (reason: string): "auth" | "rate" | "other" => (/api_error:(401|403)\b/.test(reason) ? "auth" : /api_error:429\b/.test(reason) ? "rate" : "other");

export async function runShadowProposalJob(a: {
  db: Db;
  householdId: string;
  candidate: CandidateRow;
  settings: ProposalJobSettings;
  /** この日の使用済み額（shadow_spent。永続・再起動や多重実行でも回避されない） */
  spentTodayJpy: number;
  /** この世帯の残り予算（日次・月次の小さい方）。呼び出し側が算出 */
  remainingJpy: number;
  client: Client;
  env?: Env;
  runBudget?: CallBudget;
  now?: () => Date;
  /** 検索の部品（本番の入口が渡す）。評価入口と同じ makeSearchTool を通し、本番の許可の印をつけて渡す。実取得が許可されているときだけ使う */
  searchProvider?: SearchProviderLike;
  /** テスト用: 取得の下位部品（safe-fetch）の差し替え。外部アクセスをモックしても、本番と同じ入口・許可・道具の契約を通る */
  fetchHooks?: Pick<NonNullable<Parameters<typeof makeShadowLivePublicFetch>[0]>, "fetchImpl" | "sleep" | "now">;
  /** AUTONOMY_RESTORATION（再開）: 1回の実行を安全に終えるべき時刻（関数の時間枠）。無ければ時間枠なし */
  runDeadlineMs?: number;
  /** 同じジョブの以前の実行で完了した項目（この実行では調べない） */
  doneItems?: readonly number[];
  /** 同じジョブの以前の実行で使った費用（円）。1候補の上限は再開をまたいで合算する */
  spentOnJobJpy?: number;
  /** 一次判定（2026-12）。証拠のハッシュと一次判定のAI。保存済みの判定（同じ証拠）が無ければ、調査の前にここで判定する。無ければ従来どおり（deep） */
  evidenceHash?: string;
  triageAi?: TriageAi;
}): Promise<ProposalJobResult> {
  const env = a.env ?? process.env;
  const jobStartMs = Date.now(); // 実際の時刻（基準時刻とは別）
  // ---- 多重の本番ゲート。専用キーは既存のシャドー専用キー（SHADOW_ANTHROPIC_API_KEY）。予算はDBの shadow_settings（日次）に合わせる
  // 専用キー、または明示スイッチ（SHADOW_REUSE_EXISTING_KEY=allow）で既存キー。費用の安全はDBの予算が担う。停止は環境変数（PROPOSAL_KILL・SHADOW_WORKER_KILL）と enabled=false の両方で効く。
  // 専用キーの場合だけ、他機能のキーとの共用を拒否（既存キーの再利用は明示承認済み）
  const k = shadowApiKey(env);
  const decision = productionPreviewPermission({
    env: { ...env, PROPOSAL_DAILY_BUDGET_JPY: String(a.settings.daily_budget_jpy), PROPOSAL_ANTHROPIC_API_KEY: k?.key },
    householdId: a.householdId,
    settings: { enabled: a.settings.enabled, kill: false },
    usage: { todayJpy: a.spentTodayJpy },
    otherKeys: k?.source === "dedicated" ? otherKeyValues(env) : [],
  });
  if (!decision.allowed) return { ok: false, reason: `gate:${decision.reasons[0] ?? "denied"}` };
  const upperModel = a.settings.judge_model && MODEL_PRICES[a.settings.judge_model] ? a.settings.judge_model : null; // 料金が分からないモデルは採用しない（費用を保証できない）
  const adaptive = a.settings.judge_mode === "adaptive" && !!upperModel;
  const judgeModel = adaptive ? null : upperModel; // 適応型: 1段目は調査と同じ（安価な）モデル、上位は必要なときだけ
  // 1候補の上限（承認額＝DBの設定 per_case_cap_jpy）は、再開をまたいで合算する（再開で上限を回避しない）。
  // JUDGMENT_IDENTITY_EFFICIENCY F2: コードに直書きした25円（承認値と二重の値）を撤去し、承認値はDBの設定だけにした。
  // また、日次・実行の残額不足を「1候補の上限に達した」と混同して完了扱いにしていた経路を分けた（残額不足は翌日・少し後に再開する）
  const cb = caseBudget({ perCaseCapJpy: a.settings.per_case_cap_jpy, spentOnJobJpy: a.spentOnJobJpy ?? 0, remainingJpy: a.remainingJpy, runLeftJpy: a.runBudget ? a.runBudget.remainingJpy : Infinity });
  if (!cb.ok) return { ok: false, reason: cb.reason };
  let caseCap = cb.capJpy;
  // ---- 一次判定（2026-12）: 元投稿を読み、対象外なら詳しい調査をせずに除外する。対象なら深さ（quick/standard/deep）と対象外の項目を決める
  let triage: StoredTriage | null = readStoredTriage(a.candidate.draft, a.evidenceHash);
  if (!triage && a.triageAi && a.evidenceHash) {
    const tr = await triageCandidate({ db: a.db, householdId: a.householdId, candidate: a.candidate, evidenceHash: a.evidenceHash, ai: a.triageAi, remainingJpy: caseCap, env, ...(a.now ? { now: a.now } : {}) });
    if (tr.outcome === "excluded" || tr.outcome === "held" || tr.outcome === "not_pending") return { ok: false, reason: `triage_${tr.outcome}` }; // 費用は一次判定の記録に計上済み
    if (tr.outcome === "record_failed") return { ok: false, reason: "triage_record_failed" };
    if (tr.outcome === "budget") return { ok: false, reason: "budget" };
    triage = tr.triage;
    caseCap = Math.max(0, caseCap - tr.costJpy);
  }
  const effort: TriageEffort = triage?.effort ?? (a.triageAi ? "standard" : "deep");
  const triagedOut = new Set((triage?.items ?? []).filter((x) => x.scope === "out_of_scope").map((x) => x.no));
  const t = issueProductionShadowTicket(decision, { model: env.SHADOW_PROPOSAL_MODEL?.trim() || "claude-haiku-5-5", totalCapJpy: caseCap, perCaseCapJpy: caseCap });
  if (!t.ok) return { ok: false, reason: `ticket:${t.reason}` };
  if (a.runBudget && a.runBudget.remainingCalls < 8) return { ok: false, reason: "run_call_limit" };

  // ---- 道具（共通経路 pipeline.ts と同じ契約）。実取得・画像は本番の許可を通した印つきのものだけ。検索は予算の都合で渡さない（理由を明示して記録）
  const stored = evidenceFromLastGood(a.candidate.last_good);
  const tools: PipelineTools = {};
  const why: { liveFetch?: string; search?: string; vision?: string } = { search: a.searchProvider ? undefined : "no_provider" };
  let fetchLog: LiveRecord[] = [];
  const lfAllowed = shadowLiveFetchAllowed(env);
  if (lfAllowed.ok) {
    const lf = makeShadowLivePublicFetch({ env, maxFetches: SHADOW_PROPOSAL_LIMITS.maxFetches, minIntervalMs: 1000, ...(a.fetchHooks ?? {}) });
    tools.liveFetch = lf.fetchPage;
    fetchLog = lf.log;
  } else why.liveFetch = "not_permitted";
  // 検索（評価入口と同じ makeSearchTool）。実取得が許可され、最悪費用が1件上限に収まるときだけ。収まらなければ理由つきで渡さない（無断で上限を超えない）
  const depth = depthPlan(effort, shadowProposalLimits(false));
  let useSearch = !!a.searchProvider && lfAllowed.ok && depth.search;
  if (a.searchProvider && !depth.search) why.search = `effort_${effort}`;
  if (a.searchProvider && !lfAllowed.ok) why.search = "live_fetch_not_permitted";
  if (useSearch) {
    const spf = preflightRun({ model: judgeModel ?? t.ticket.model, totalJpy: caseCap, perCaseJpy: caseCap, cases: 1, limits: shadowProposalLimits(true, judgeModel ?? undefined), maxInputTokens: 24_000, maxOutputTokens: OUTPUT_MAX_TOKENS, searchWorstJpy: SHADOW_SEARCH_WORST_JPY });
    if (!spf.ok) {
      useSearch = false;
      why.search = "budget_per_case";
    }
  }
  if (useSearch && a.searchProvider) tools.search = markShadowTool(makeSearchTool(a.searchProvider));
  const limits = depthPlan(effort, shadowProposalLimits(useSearch, judgeModel ?? undefined)).limits;

  // ---- 実行前の最悪費用の検査（通らなければ1回も呼ばない）。画像解析を渡すときは、その最悪費用も予約に含める
  const imageWorst = worstCaseVisionCallJpy(t.ticket.model, [{ width: 1200, height: 1600 }]);
  // 画像の解析（利用者承認 2026-11-28: 本番シャドーでの画像の解析を承認）。停止: 環境変数 SHADOW_VISION=off
  const visionOff = env.SHADOW_VISION === "off";
  const wantVision = (stored?.imageRefs?.length ?? 0) > 0 && !visionOff && depth.vision;
  // 画像の枚数: 深さに応じて増やす（1枚に限っていたため、2枚目に書かれた商品名を読めない候補があった）。予算に収まらなければ1枚に減らす
  let nImages = Math.max(1, Math.min(stored?.imageRefs?.length ?? 0, effort === "deep" ? 4 : 2));
  const pfOf = (withImage: boolean) => preflightRun({ model: judgeModel ?? t.ticket.model, totalJpy: caseCap, perCaseJpy: caseCap, cases: 1, limits, maxInputTokens: 24_000, maxOutputTokens: OUTPUT_MAX_TOKENS, ...(withImage ? { images: { perCaseCount: nImages, worstJpyEach: imageWorst } } : {}) });
  let useVision = wantVision;
  let pf = pfOf(useVision);
  if (useVision && nImages > 1 && (!pf.ok || pf.warnings.some((w) => w.startsWith("per_case_cannot_afford_image")))) {
    nImages = 1;
    pf = pfOf(true);
  }
  if (useVision && (!pf.ok || pf.warnings.some((w) => w.startsWith("per_case_cannot_afford_image")))) {
    useVision = false; // 画像の最悪費用が1件上限に収まらない: 画像は解析せず、理由を記録（無断で上限を超えない）
    why.vision = "budget_per_case";
    pf = pfOf(false);
  }
  if (!pf.ok) return { ok: false, reason: "budget" };
  if (!wantVision) why.vision = visionOff ? "disabled" : (stored?.imageRefs?.length ?? 0) > 0 ? `effort_${effort}` : "no_images";

  // 取得元ページの事前取得・保存（AIの費用なし・現行の収集とは独立）。保存した全文は、調査（generate の fetchPage）が最優先で読む。失敗しても調査は続く
  let prefetch = "not_permitted";
  if (lfAllowed.ok) {
    const pre = makeShadowLivePublicFetch({ env, maxFetches: 1, minIntervalMs: 1000, ...(a.fetchHooks ?? {}) });
    prefetch = (await prefetchSourcePage({ db: a.db, householdId: a.householdId, candidate: a.candidate, fetchPage: pre.fetchPage, ...(a.now ? { now: a.now } : {}) })).status;
  }
  const diagnostics: Record<string, number> = {};
  const state: { fatal: "auth_error" | "rate_limited" | null } = { fatal: null };
  const onDiagnostic = (d: AiDiagnostic): void => {
    const key = `${d.role}:${d.reason}`.slice(0, d.reason.startsWith("api_error:400") ? 200 : 80);
    diagnostics[key] = (diagnostics[key] ?? 0) + 1;
    const c = classify(d.reason);
    if (c === "auth") state.fatal = "auth_error";
    else if (c === "rate") state.fatal = "rate_limited";
  };
  const basisAt = stored?.fetchedAt ?? null; // 収集時刻（評価の基準時刻）
  // 思考: 調査・既定の判断・上位の調査と判断のすべて（後半だけ削らない）。呼び出しの待ち時間は実行の終わりに合わせる
  const think = shadowThinkingEnabled(env) && depth.think;
  const callDeadline = a.runDeadlineMs !== undefined ? (): number => a.runDeadlineMs! : undefined;
  const ai = (extra: { reason?: (d: AiDiagnostic) => AiDiagnostic } = {}) => ({ onDiagnostic: (d: AiDiagnostic) => onDiagnostic(extra.reason ? extra.reason(d) : d), ...(think ? { thinking: true, effort: SHADOW_THINKING_EFFORT } : { effort: SHADOW_JUDGE_EFFORT }), ...(callDeadline ? { callDeadlineMs: callDeadline } : {}) });
  const agent = makeAnthropicResearchAgent(a.client, { model: t.ticket.model, ...ai() });
  const judge = makeAnthropicRegistrationJudge(a.client, { model: judgeModel ?? t.ticket.model, ...ai() });
  // 上位: 判断だけでなく、自ら検索・取得・原文の読み戻しをする調査AIも持つ（AUTONOMY_RESTORATION）。上げるかは固定の条件でなく、検証の矛盾・重大な不明・AI自身の要求で決まる
  const upperTag = { reason: (d: AiDiagnostic): AiDiagnostic => ({ ...d, reason: `upper:${d.reason}` }) };
  const escalation = adaptive && upperModel && depth.upper ? { judge: makeAnthropicRegistrationJudge(a.client, { model: upperModel, ...ai(upperTag) }), agent: makeAnthropicResearchAgent(a.client, { model: upperModel, ...ai(upperTag) }), model: upperModel, primaryModel: t.ticket.model, auditRate: SHADOW_AUDIT_RATE } : undefined;
  const budget = new CallBudget({ maxCalls: 60, maxCostJpy: caseCap }); // 呼び出しの回数は暴走防止の外枠（費用は caseCap が縛る）
  // 同一性（JUDGMENT_IDENTITY_EFFICIENCY §2）: 登録済みの抽選・他の候補の登録案との照合を、登録案の中に保存する（抽選は変えない）。停止: 環境変数 SHADOW_IDENTITY=off
  const identity = env.SHADOW_IDENTITY === "off" ? undefined : { judge: makeAnthropicIdentityJudge(a.client, { model: t.ticket.model, onDiagnostic: (d) => onDiagnostic({ ...d, reason: d.reason }), effort: think ? SHADOW_THINKING_EFFORT : SHADOW_JUDGE_EFFORT, ...(think ? { thinking: true } : {}) }), model: t.ticket.model };
  if (useVision) {
    // 画像解析も同じ予算（budget）を共有する。枚数は nImages。取得は既存の安全な画像取得（SSRF・サイズ・時間の検査）
    const v = makeRealVisionClient({ client: a.client as never, ticket: t.ticket, budget, fetchImage: (u) => fetchPublicImage(u), splitImage: splitPublicImage, model: t.ticket.model, maxImages: nImages });
    tools.vision = markShadowTool(v.vision);
  }
  const clock = basisClock(a.candidate, a.now ?? (() => new Date())); // 収集時刻（評価入口と同じ共通規則）
  const r = await generateProposalsForCandidate({
    db: a.db,
    householdId: a.householdId,
    candidate: a.candidate,
    env,
    deps: assembleGenerateDeps({ agent, judge, ticket: t.ticket, budget, limits, perItemCapJpy: caseCap, tools, ...(identity ? { identity } : {}), ...(a.runDeadlineMs !== undefined ? { runDeadlineMs: a.runDeadlineMs } : {}), ...(a.doneItems?.length || triagedOut.size ? { skipItems: new Set([...(a.doneItems ?? []), ...triagedOut]) } : {}), ...(escalation ? { escalation, modelId: `${t.ticket.model}+adaptive:${upperModel}` } : {}), ...(judgeModel && judgeModel !== t.ticket.model ? { modelId: `${t.ticket.model}+judge:${judgeModel}` } : {}), now: clock, learn: true, shouldStop: () => state.fatal !== null }),
  });
  if (a.runBudget) absorbBudget(a.runBudget, budget);
  const spent = Math.round(budget.costJpy * 10_000) / 10_000;
  const bump = (m: Record<string, number>, k: string): void => {
    m[k] = (m[k] ?? 0) + 1;
  };
  const trace: ProposalTrace = { tools: toolReport(tools, why), fetches: fetchLog.slice(0, 12).map((x) => ({ host: x.host, outcome: x.outcome })), endReasons: {}, urlStatuses: {}, pages: 0, turns: 0, prefetch };
  if (!r.ok) return { ok: false, reason: `generate:${r.reason}`, costJpy: spent, trace, ...(state.fatal ? { fatal: state.fatal } : {}) };
  const decisions: Record<string, number> = {};
  const rev = { rounds: 0, verified: 0, held: 0 };
  for (const x of r.records) {
    decisions[x.decision] = (decisions[x.decision] ?? 0) + 1;
    bump(trace.endReasons, x.endReason ?? "?");
    bump(trace.urlStatuses, x.urlStatus);
    trace.pages += x.pages.length;
    trace.turns += x.turns;
    const m = /\|rev:(\d+)/.exec(x.stopReason);
    if (m) {
      rev.rounds += Number(m[1]);
      if (x.verified) rev.verified++;
      else rev.held++;
    }
  }
  if (r.storage.images) trace.images = { ...r.storage.images } as unknown as Record<string, number>;
  const failedAll = r.records.length > 0 && r.records.every((x) => x.decision === "none");
  let pendingItems = r.pendingItems ?? [];
  let doneItems = [...(a.doneItems ?? []), ...(r.processedItems ?? [])];
  // 一次判定の深さで確定に至らなかった項目は、1段深くして次の実行で調べ直す（最大2段。費用は1候補の上限が縛る）
  let escalated: number[] = [];
  if (triage && !state.fatal && !failedAll && (triage.escalations ?? 0) < 2) {
    const esc = itemsToEscalate(effort, r.records);
    if (esc.length && (await saveEscalation(a.db, a.householdId, a.candidate.id, triage))) {
      escalated = esc;
      pendingItems = [...new Set([...pendingItems, ...esc])].sort((x, y) => x - y);
      doneItems = doneItems.filter((n) => !esc.includes(n));
    }
  }
  return {
    ok: true,
    effort,
    ...(escalated.length ? { escalated } : {}),
    // partial = 時間・中止で調べていない項目、または深くして調べ直す項目が残る（次の実行で再開する。保留・除外ではない）
    status: failedAll ? "error" : r.stopped || pendingItems.length ? "partial" : "accepted",
    doneItems,
    pendingItems,
    ...(r.totalItems !== undefined ? { totalItems: r.totalItems } : {}),
    ...(r.interruptedItems?.length ? { interruptedItems: r.interruptedItems } : {}),
    proposals: r.records.length,
    inserted: r.save.inserted,
    costJpy: spent,
    stopped: r.stopped,
    diagnostics,
    revisions: rev,
    basisAt,
    decisions,
    trace,
    items: trialItems(r.records),
    ...(state.fatal ? { fatal: state.fatal } : {}),
  };
}
