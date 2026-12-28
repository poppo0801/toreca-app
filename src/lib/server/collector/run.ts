import { buildEvidence, carryOverRechecked, evidenceFromLastGood, imageReadingsFromExtraction, MAX_EVIDENCE_LINKS, MAX_IMAGE_REFS, type StoredEvidence } from "@/lib/collector/evidence";
import { shadowJobHash } from "@/lib/collector/shadow-hash";
import { legacyMayDecide, loadDecisionEngine, type DecisionEngine } from "@/lib/server/decision-engine";
import { ONLINE_STORE_NAME, isOnlineStore } from "@/lib/store-online";
import "server-only";
import { createHash } from "node:crypto";
import { normalizeConditions, evaluateCandidate, preScreenFromList, type CollectionConditions } from "@/lib/collector/conditions";
import { judgeRelevance, normalizeUrl, parseListHints, parseListing, looksLikeLottery, type AdapterId, type ListHints, type ListingEntry } from "@/lib/collector/listing";
import { remainingPosts, X_COST_PER_POST_JPY, type QuotedPost, type XPost, type XProfile } from "@/lib/collector/x-posts";
import { isReady } from "@/lib/collector/ready";
import { extractPageText } from "@/lib/ai/page-text";
import { ExtractorError, PROMPT_VERSION, type LotteryExtractor } from "@/lib/ai/provider";
import { buildDraft, findDuplicates, urlIdentity } from "@/lib/lottery-match";
import { autoDedupeKey } from "@/lib/lottery-dedupe-key";
import type { LotteryInput } from "@/lib/lottery-input";
import { storeDistance } from "@/lib/store-distance";
import { extractFromRequest, runExtraction, type ExtractResult } from "@/lib/server/lottery-extract-service";
import { estimateCostJpy as estimateAiCostJpy, USD_JPY_ESTIMATE } from "@/lib/ai-cost";
import { monthBudget } from "@/lib/server/ai-budget";
import { loadAppDataLite, saveLottery, type Db } from "@/lib/server/lottery-service";
import { fetchXPost } from "@/lib/server/x-source";
import { fetchRespectingRobots, type SafeFetchResult } from "@/lib/server/safe-fetch";
import { fetchXImage, type XClient } from "@/lib/server/collector/x-client";
import { enrichXPost, LINKED_PAGE_MAX_CHARS, makeXRichFetcher, type FetchControl } from "@/lib/server/collector/x-rich";
import { DEFAULT_RUN_LIMITS, HostThrottle, RunFetchBudget } from "@/lib/collector/fetch-control";
import { addFullPage, carryFullPages, rememberFullPages, toQueuedPage } from "@/lib/server/collector/collected-docs";
import { researchViewOf } from "@/lib/server/collector/page-view";
import { MAX_ATTEMPTS as QUEUE_MAX_ATTEMPTS, backoffMs, budgetCallsLeft, reserveEstimateJpy, isoToFlex, jstDayString, priorityScore, detectCancel, diffAgainstLottery, hashNormalized, normalizeForHash, isNewRound, classifyFailure, FAIL_KIND_LABEL, listReopen, type FailKind, type FieldChange } from "@/lib/collector/queue";
import { runMemoPass } from "@/lib/server/collector/memos";
import { saveCandidateRows } from "@/lib/server/collector/save-rows";
import { excludedChainReason, matchExcludedChain, type ExcludedChain } from "@/lib/collector/chain-exclusion";
import { loadExcludedChains } from "@/lib/server/collector/chain-exclusion-load";
import { reconcileAutoRegistered, recordMergedSource } from "@/lib/server/collector/dedupe-guard";
import { afterCollectedRegistration } from "@/lib/server/collector/grouping-hook";
import { runInvestigation } from "@/lib/server/collector/investigation-hook";
import { loadHumanKnowledge } from "@/lib/server/collector/human-knowledge-load";
import { unifiedMode } from "@/lib/case-model/flag";
import { beginShadow, type LegacyCapture } from "./shadow-hook";
import { proposalAfterCandidate, storeCollectedEvidence } from "./proposal-hook";
import { maybeEnqueueLinkRechecks, maybeRunLinkRechecks } from "./link-recheck";
import { intakeCollectedImages } from "./image-intake";
import { selectHostGate } from "./db-host-gate";
import { buildAiContext } from "@/lib/case-model/context";
import { aiInputRecord, type AiInputRecord } from "@/lib/case-model/redact";
import { caseFromExtraction, caseFromInput } from "@/lib/case-model/from-extraction";
import { caseFromOpen } from "@/lib/case-model/from-open";
import { summarizeIntegration, type IntegrationInput, type IntegrationResult } from "@/lib/case-model/integrate";
import { buildJudgment, investigationNeeds, type InvestigationState } from "@/lib/case-model/judgment";
import { applyCaseFileToExtraction } from "@/lib/case-model/merge";
import { applyCaseFileLegacy } from "@/lib/case-model/legacy-merge";
import { humanHintsFor, knownChainNames, type HumanKnowledge } from "@/lib/case-model/human-knowledge";
import type { InvestigateFn } from "@/lib/case-model/investigation-types";
import { emptyCase, type Actor, type CaseFile, type DecisionRecord, UnreflectedInfo, CaseFieldKey } from "@/lib/case-model/types";
import { snapshotOfInput } from "@/lib/merged-sources";
import { deepClean, safeSlice, safeSliceEnd } from "@/lib/text-safe";
import { emptyFunnel, funnelLine, judgeXPost, productTerms, type XFunnel } from "@/lib/collector/x-relevance";
import type { ImageStats } from "@/lib/server/collector/x-rich";
import { listInfoFromQueued, rebuildQueued, type AiReason } from "@/lib/collector/queued";
import { dueSources, runResultOf, type AttemptStatus } from "@/lib/collector/schedule";
import { lowInfoOverride, decideHold, hostOf, hostRole, matchExclusion, triagePatch, type ExclusionRule } from "@/lib/collector/triage";
import { activeUserRules, chainAreaSets } from "@/lib/server/collector/user-rules-load";
import type { UserRule } from "@/lib/collector/user-rules";
import { activeExclusions, altPlanFor, recordAltSuccess, recordHardSource } from "@/lib/server/collector/sources-health";
import { loadXIdentities, loadXLinks, saveXIdentity } from "@/lib/server/collector/x-accounts";
import { identifyAccount, identityHint, type AccountIdentity, type SavedIdentity } from "@/lib/collector/store-identity";
import { otherTcgItemIndexes, productNamesOf, tcgTextsOf } from "@/lib/collector/category";
import { PREFECTURE_LIST } from "@/lib/geo";
import { applyAccountHint, normUsername, usernameFromPostUrl, type XLink } from "@/lib/collector/x-accounts";
import { dropUsernameChain, resolveXChain } from "@/lib/collector/x-chain";
import { SELECT_STORE_PLACEHOLDER } from "@/lib/applied-store";
import { detectStoreSelect } from "@/lib/collector/store-select";
import { judgeForm } from "@/lib/lottery-form";
import { addTrace, buildUnderstanding, decideApplyUnit, hasSiblingStorePages, type TraceStep } from "@/lib/collector/understanding";
import { knowledgeFor } from "@/lib/collector/knowledge/chain-knowledge";
import { buildReferencePacket } from "@/lib/case-model/reference";
import { resolveChainName } from "@/lib/case-model/chain-resolve";
import { inferenceLabel, platformOf, tendencyFor, type FormInference } from "@/lib/case-model/form-inference";
import { inferWithStructure } from "@/lib/case-model/apply-structure";
import { analyzeLivePocket } from "@/lib/collector/livepocket-structure";
import { assessItemProvenance, type ProvenanceAssessment } from "@/lib/collector/source-provenance";
import { spotCheckEligible, spotCheckRate } from "@/lib/case-model/spot-check";
import { chainCanonicalKey } from "@/lib/chain-normalize";
import { planMultiProduct } from "@/lib/collector/multi-product";
import { decideDisposition } from "@/lib/collector/disposition";
import { corroborateAccount, describeEvidence } from "@/lib/collector/account-evidence";
import { judgeRegion, isRegionReason, regionExclusionOf } from "@/lib/collector/region";
import { decideRegistration, isUnmanagedConflict } from "@/lib/collector/attention";
import { classifyReviewReasons } from "@/lib/collector/review-reasons";
import { addProductsToLottery, autoCompleteConditions, autoCompleteLottery, markEndCandidates } from "@/lib/server/collector/complete";
import { tryAutoUpdate } from "@/lib/server/collector/auto-update";
import { ageDaysOf, classifyStage, hasLotteryWording, isSpeculative, STAGE_LABEL } from "@/lib/collector/stage";
import { diffTracking, inheritTracking, type Tracking } from "@/lib/collector/tracking";
import { judgeAnnouncement, nextOutcome } from "@/lib/collector/announcement";
import { conditionDiff, conditionDiffText } from "@/lib/collector/condition-diff";
import { assessCompleteness } from "@/lib/collector/completeness";
import { classifySource, conflictLabels, FIELD_LABEL, mergeSides, provenanceFor, type FieldSource, type SourceContext } from "@/lib/collector/fields";
import { sourceBasis } from "@/lib/collector/source-basis";
import { isSupplement, matchOpen, matchSupplement, type OpenLite } from "@/lib/collector/supplement";
import { officialHostsFor } from "@/lib/server/collector/official-hosts";
import { loadOpen, loadRecentRegistered, loadSourceCtx } from "@/lib/server/collector/open";
import type { RequirementTag } from "@/lib/lottery-taxonomy";
import { lotteryRow } from "@/lib/lottery-payload";
import { UPDATE_COLUMNS as UPDATE_KEYS } from "@/lib/collector/auto-update";
import type { Json } from "@/types/database";
import type { AppData, Chain } from "@/types/domain";

/**
 * 抽選情報の自動収集（Stage 4C）。
 *   収集元 → 告知リンク/X投稿 → 関連判定(ルール) → AI読み取り(既存の共通処理) → 収集条件 → マスター照合 → 重複検出 → 候補/自動登録
 * - 自動収集は要チェックにしない・応募記録を作らない・既存抽選の確定情報を書き換えない（重複時は情報源URLの追加のみ）
 * - 手動実行は利用者のログインで登録。定期実行(service_role)は、service_role専用の登録関数(save_lottery_tx_as)で、条件に一致し情報が十分な抽選だけを自動登録する
 * - AI・X APIは上限(1回あたり/月額予算/既存のAI利用上限)の範囲内でのみ呼ぶ。上限を超える分は次回に回す(キュー)
 */

export const WEB_LIST_MAX_BYTES = 4_500_000;
const MAX_NEW_PER_SOURCE = 60;
/** 新しいXアカウントの初回の取得は、この日数分に絞る（以後は since_id で続きから） */
const X_FIRST_FETCH_DAYS = 14;
/** 1回の収集でこれを超える新規候補が出たら警告する */
const MASS_NEW_WARN = 150;
const STALE_RUN_MS = 15 * 60_000;
const MAX_ATTEMPTS = QUEUE_MAX_ATTEMPTS;
/** AI読み取りを並行して行う件数(60秒の実行時間の中で、より多く解析するため) */
const AI_CONCURRENCY = 4;

export interface CollectDeps {
  /** NEW_AI_LAUNCH: 判断の主体（decision-engine.ts）。new／unknown のとき、旧方式は登録・除外・統合・既存の補足をしない（原文の保存と下書きまで）。未設定は実行の最初に読む */
  decisionEngine?: DecisionEngine;
  /** Stage 10K: 新AIシャドーのキューへの投入口（既定は未設定＝何もしない）。AIは呼ばず・待たない。旧方式の確定・保存の後に、保存した原文のハッシュだけを渡す */
  shadowEnqueue?: (candidateId: string, evidenceHash: string) => Promise<boolean>;
  /** 商品マスター由来の関連語（Stage 9B。X投稿の関連判定用。未設定なら初回に読み込む） */
  knownTerms?: string[];
  db: Db;
  householdId: string;
  trigger: "manual" | "cron";
  now: Date;
  /** 登録先のプロフィール(更新者)。cron では null */
  actor: string | null;
  /** 利用者のログインで実行している（抽選の自動登録ができる） */
  canRegister: boolean;
  /** 定期実行（ログインなし）でも、条件に一致し情報が十分な抽選を自動登録する（service_role専用の登録関数を使う） */
  serviceRegister?: boolean;
  extractor: LotteryExtractor | null;
  fetchList?: (url: string) => Promise<SafeFetchResult>;
  fetchPage?: (url: string) => Promise<SafeFetchResult>;
  fetchOembed?: typeof fetchXPost;
  xClient: XClient | null;
  fetchImage?: typeof fetchXImage;
  /** 取得の負荷制御（ホスト別の間隔・同時接続・バックオフ・1回の実行の総量）。processQueue が実行の最初に用意する */
  fetchControl?: FetchControl;
  budgetMs?: number;
  /** 円換算の為替レート(世帯の設定)。実行の最初に読み込む */
  usdJpy?: number;
  /** 指定した収集元だけ実行する */
  onlySourceIds?: string[];
  /** 定期収集のスロット。指定すると、その収集元だけを取得し、取得結果を定期収集の記録として残す（手動収集の履歴とは独立） */
  scheduled?: { slotDate: string; sourceIds: string[] };
  /** 利用者が登録した公式Xアカウントの対応づけ（解析の開始時に読み込む） */
  xLinks?: Map<string, XLink>;
  /** 確認済みのXアカウントと店舗の対応（自動で読み取ったもの。解析の開始時に読み込む） */
  xIdentities?: Map<string, SavedIdentity>;
  /** Stage 9H-3B: AI調査の呼び出し（テスト・開発用の差し替え。未指定なら investigation-hook。共通基盤のフラグが無効なら使われない） */
  investigate?: InvestigateFn;
  /** Stage 9H-3F: 調査結果の合流方式。legacy=従来の規則（3方式の比較のB方式）／未指定=統合処理（9H-3E）。判断履歴のフラグが有効なときだけ使われる */
  mergeMode?: "legacy" | "integrated";
  /** Stage 9H-3B: 過去の人間の評価から作った参考情報（未指定ならフラグ有効時に評価JSONから読み込む） */
  humanKnowledge?: HumanKnowledge;
  /** 情報源の分類に使う文脈（解析の開始時に読み込む） */
  sourceCtx?: SourceContext;
  /** 「信頼性なし」で除外した系列（解析の開始時に読み込む。Stage 7Q） */
  excludedChains?: ExcludedChain[];
}

export interface SourceReport {
  sourceId: string;
  name: string;
  status: string;
  message: string;
  items: number;
  newCount: number;
  /** Xの収集元: 各段階で何件が次へ進んだか */
  funnel?: XFunnel;
}

export type CollectOutcome =
  | {
      ok: true;
      runId: string;
      aiCalls: number;
      xCalls: number;
      xPosts: number;
      newCount: number;
      /** 一覧の表示だけで、AI読み取りの前に除外した件数 */
      screened: number;
      /** 解析待ちの残り */
      queued: number;
      registered: number;
      errors: number;
      pending: number;
      sources: SourceReport[];
      notices: string[];
    }
  | { ok: false; code: "already_running" | "error"; message: string };

type SourceRow = {
  id: string;
  kind: "web" | "x";
  name: string;
  url: string | null;
  x_username: string | null;
  x_user_id: string | null;
  adapter: string;
  enabled: boolean;
  interval_hours: number;
  last_attempt_at: string | null;
  last_success_at: string | null;
  x_since_id: string | null;
  consecutive_failures: number;
};

interface QueuedPayload {
  queued: {
    kind: "web_page" | "x_oembed" | "x_post";
    url: string;
    title: string;
    context: string;
    /** 一覧の1枚のカード全体の文章（商品名・店舗名・締切・条件）。取得制限のときの二次情報として使う */
    card?: string;
    /** 一覧のカードの構造から読み取れた店舗名・商品名 */
    fields?: { store?: string; product?: string };
    sourceName: string;
    post?: { id: string; text: string; images: string[]; links: string[]; /** Stage 10M: 短縮URL→展開後URL の対応（まとめ投稿の項目ごとの応募先） */ linkMap?: { short: string; url: string }[]; createdAt: string; username?: string; /** 投稿者の固定ID（アカウント名が変わっても同じ店舗として扱うため） */ authorId?: string; profile?: XProfile; quoted?: QuotedPost; replyToId?: string };
    /** 画像の扱い（見つかった／取得できた／AIへ渡した）。解析時に記録する */
    imageStats?: ImageStats;
    /** Stage 9Z: 解析時に実際に取得できた本文（保存用。AIの抽出結果ではない原文。解析後に last_good.evidence へ保存する） */
    evidenceText?: string;
    evidenceVia?: "x_oembed" | "web_fetch";
    /** Stage 10J: 解析時に取得できた、投稿内のリンク先の公開ページ本文（保存用。投稿本文とは別の出典として last_good.evidence.linkedPages に保存） */
    linkedPages?: { url: string; text: string; fullChars?: number; truncated?: boolean; depth?: 0 | 1; fromUrl?: string; origins?: string[]; shortUrl?: string }[];
    /** Phase 2: 発見した全リンクの台帳（取得できた／できなかった／選ばなかった理由） */
    linkLedger?: StoredEvidence["linkLedger"];
    /** AI解析へ回した根拠（本文／画像／引用／リンク） */
    relevanceBasis?: string;
    /** 利用者のXブックマーク由来（Stage 6I。収集元ではなく、利用者が選んだ投稿） */
    bookmark?: boolean;
    /** 取得の経路（X API／公開oEmbed） */
    xVia?: "api" | "oembed";
    /** 保存済みの画像が取得できず、X APIで投稿を取り直した（1回だけ） */
    refetched?: boolean;
    attempts: number;
    /** 一覧の表示から読み取れた締切・地域（AI解析の優先順位と、解析前の再確認に使う） */
    hints?: ListHints;
    /** 内容の変更を検出した再解析（既存の抽選の更新提案を作る） */
    changed?: boolean;
    /** 同じURLで新しい抽選回が始まった（前回の締切より後の応募期間） */
    newRound?: boolean;
    /** 取得が制限されたページのため、まとめサイトの一覧の表示（二次情報）から読み取った */
    viaList?: boolean;
    /** 過去の代替成功の記録により、取得制限のURLへ再アクセスせずに読み取った */
    altSkipped?: boolean;
    /** 一覧の表示から読み取ることになった元の取得失敗の原因 */
    viaKind?: FailKind;
    /** 優先収集メモに関連する候補 */
    memoId?: string;
    /** AI解析の実行理由（内部ログ） */
    reason?: AiReason;
    /** 一覧から card/fields/hints を取得した時刻 */
    listSeenAt?: string;
    /** Stage 9H-3B: AIへ渡した入力の記録（共通基盤のフラグが有効なときだけ。本文は伏せ字・短い抜粋のみ） */
    aiInput?: AiInputRecord;
  };
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const jstMonthStart = (now: Date) => {
  const m = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit" }).format(now);
  return new Date(`${m}-01T00:00:00+09:00`).toISOString();
};
const host = (u: string) => {
  try {
    return new URL(u).hostname.slice(0, 255);
  } catch {
    return null;
  }
};

/** 世帯の収集条件・収集元の初期値を用意する（無いときだけ。既存の設定は変えない） */
export async function ensureCollectionDefaults(db: Db, householdId: string): Promise<void> {
  const s = await db.from("collection_settings").select("id").eq("household_id", householdId).limit(1);
  if (!s.error && (s.data ?? []).length === 0) await db.from("collection_settings").insert({ household_id: householdId });
  const src = await db.from("collection_sources").select("id").eq("household_id", householdId).limit(1);
  if (!src.error && (src.data ?? []).length === 0) {
    await db.from("collection_sources").insert([
      { household_id: householdId, kind: "web", name: "pokeso", url: "https://pokeso.jp/chusen", adapter: "pokeso" },
      { household_id: householdId, kind: "web", name: "トレカ日和", url: "https://torecabiyori.com/chusen/pokemon/", adapter: "torecabiyori" },
      { household_id: householdId, kind: "x", name: "OnchainOutlaw", x_username: "OnchainOutlaw", adapter: "x" },
      { household_id: householdId, kind: "x", name: "pokecachan", x_username: "pokecachan", adapter: "x" },
    ]);
  }
}

export function conditionsFromRow(row: Record<string, unknown>): CollectionConditions {
  return normalizeConditions({
    prefectures: row.prefectures,
    includeOnline: row.include_online,
    maxDistanceKm: row.max_distance_km,
    applyMethods: row.apply_methods,
    receiveMethods: row.receive_methods,
    reqInclude: row.req_include,
    reqExclude: row.req_exclude,
    productMode: row.product_mode,
    productIds: row.product_ids,
    statusMode: row.status_mode,
    trackUpcoming: row.track_upcoming,
  });
}

type StatKey = "ai_log_failures" | "discovered_new" | "discovered_initial" | "changed" | "duplicates" | "excluded" | "ai_calls" | "ai_success" | "ai_failed" | "registered_new" | "provisional_registered" | "failed_jobs" | "x_posts_manual" | "updated_existing" | "review_added" | "input_tokens" | "output_tokens" | "cost_jpy" | "queue_remaining" | "registered_caution" | "excluded_region";
export type StatDelta = Partial<Record<StatKey, number>> & { /** 確認待ちになった理由の分類ごとの件数（Stage 7A） */ reasons?: Record<string, number> };

/** 日別統計(日本時間の日付)への原子的な加算。統計の失敗で本処理を止めない */
export async function bumpStats(db: Db, householdId: string, now: Date, delta: StatDelta): Promise<void> {
  const { reasons, ...nums } = delta;
  const clean: Record<string, unknown> = Object.fromEntries(Object.entries(nums).filter(([k, v]) => typeof v === "number" && (v !== 0 || k === "queue_remaining")));
  if (reasons && Object.keys(reasons).length > 0) clean.reasons = reasons;
  if (Object.keys(clean).length === 0) return;
  await db.rpc("bump_collection_stats", { p_household: householdId, p_day: jstDayString(now), p_delta: clean as unknown as Json }).then(() => undefined, () => undefined);
}

/** AI読み取りの利用記録（既存の費用管理と同じテーブル）と、日別統計（回数・成功/失敗・トークン・費用）。入力した本文・画像そのものは保存しない */
async function logAi(deps: CollectDeps, result: ExtractResult, sourceUrl: string, reason: AiReason = "initial"): Promise<number> {
  const usedAi = result.ok || result.code !== "fetch_failed";
  let cost = 0;
  if (usedAi) {
    const input = result.usage?.input ?? 0;
    const output = result.usage?.output ?? 0;
    cost = result.engine === "anthropic" ? (estimateAiCostJpy(result.model, input, output, deps.usdJpy ?? USD_JPY_ESTIMATE) ?? 0) : 0;
    const valid = result.ok || result.code === "not_lottery" || result.code === "nothing_found";
    await bumpStats(deps.db, deps.householdId, deps.now, { ai_calls: 1, ai_success: valid ? 1 : 0, ai_failed: valid ? 0 : 1, input_tokens: input, output_tokens: output, cost_jpy: Math.round(cost * 10000) / 10000 });
  }
  const status = result.ok ? (result.extraction.applyDeadline.precision === "unknown" || result.extraction.items.length === 0 ? "partial" : "ok") : result.code === "rate_limited" ? "rate_limited" : result.code === "fetch_failed" ? "fetch_failed" : "failed";
  // システム実行（cron・ワーカー。ログインなし）は user_id なし＋actor_kind=system。利用者の手動実行は従来どおり利用者として記録する
  const system = !deps.canRegister;
  const row = {
    household_id: deps.householdId,
    trigger_reason: reason,
    kind: result.kind,
    engine: result.ok ? result.engine : (result.engine ?? "none"),
    status,
    source_host: host(sourceUrl),
    input_tokens: result.usage?.input ?? null,
    output_tokens: result.usage?.output ?? null,
    model: result.engine === "anthropic" ? (result.model ?? null) : null,
    prompt_version: result.ok ? result.promptVersion : PROMPT_VERSION,
    extraction: result.ok ? (result.extraction as unknown as Json) : null,
  };
  let ins = await deps.db.from("ai_extraction_logs").insert({ ...row, actor_kind: system ? "system" : "user", ...(system ? { user_id: null } : {}) } as never);
  // ログイン中の利用者の接続で動いている場合（システム行は書けない=RLS）は、利用者の実行として保存する
  if (ins.error?.code === "42501" && system) ins = await deps.db.from("ai_extraction_logs").insert({ ...row, actor_kind: "user" } as never);
  // 保存の失敗を見逃さない: 原因を記録し（秘密・本文は含めない）、日別統計に失敗件数を残す。費用は日別統計側にも記録済みなので予算の判定は過少にならない
  if (ins.error && usedAi) {
    console.error(`[ai-log] ai_extraction_logs の保存に失敗しました code=${ins.error.code ?? "?"} actor=${system ? "system" : "user"} reason=${reason}`);
    await bumpStats(deps.db, deps.householdId, deps.now, { ai_log_failures: 1 });
  }
  return cost;
}

/** 自動収集の1時間あたりのAI読み取りの上限（外部APIへの負荷を抑えるための内部の速度制限。費用の制御ではなく、日次の件数上限でもない） */
const COLLECTOR_HOURLY_RATE = 120;

/**
 * 今回のAI読み取りの上限。日次の件数上限はない（Stage 5T で廃止）。費用は月額予算で制御する。
 *  - 自動AI解析がONで、月額予算が残っている（残額が1回の見込みに満たない分は始めない。実際の呼び出しの直前に、予約でも並列実行を含めて予算内かを確認する）
 *  - 1時間あたりの速度制限（外部APIの負荷対策）
 */
export async function aiAllowance(deps: CollectDeps, perRun: number): Promise<{ allowed: number; note: string; stop: "budget" | "auto_off" | "hourly" | "none_ai" | null }> {
  // 2026-12: 新方式が判断の主体のときは、旧方式のAI読み取りを呼ばない（取得と原文の保存だけ）。旧方式のAI予算・速度制限は関係しない
  deps.decisionEngine ??= (await loadDecisionEngine(deps.db, deps.householdId)).engine;
  if (!legacyMayDecide(deps.decisionEngine)) return { allowed: perRun, note: "", stop: null };
  if (!deps.extractor) return { allowed: 0, note: "AIが未設定のため、読み取りは行いません", stop: "none_ai" };
  if (deps.extractor.engine !== "anthropic") return { allowed: perRun, note: "", stop: null };
  let budgetLeft = Number.POSITIVE_INFINITY;
  try {
    const b = await monthBudget(deps.db, deps.householdId);
    deps.usdJpy = b.rate;
    if (!b.autoAiEnabled) return { allowed: 0, note: "自動AI解析がOFFに設定されているため、読み取りは行いません", stop: "auto_off" };
    budgetLeft = budgetCallsLeft(b.budgetJpy, b.costJpy);
    if (b.blocked || budgetLeft <= 0) return { allowed: 0, note: "今月のAI予算に達したため、新しい解析を停止しています", stop: "budget" };
  } catch {
    /* 予算の取得に失敗したときは、安全側に1件ずつ進める（実際の呼び出しの直前の予約で再確認する） */
    budgetLeft = 1;
  }
  const hourly = Number(process.env.COLLECTOR_AI_HOURLY_LIMIT) > 0 ? Number(process.env.COLLECTOR_AI_HOURLY_LIMIT) : COLLECTOR_HOURLY_RATE;
  const h = await deps.db.from("ai_extraction_logs").select("id", { count: "exact", head: true }).eq("household_id", deps.householdId).gte("created_at", new Date(deps.now.getTime() - 3600_000).toISOString()).neq("status", "not_configured");
  const left = hourly - (h.count ?? 0);
  if (left <= 0) return { allowed: 0, note: "1時間あたりのAI読み取りの速度制限に達しているため、続きは次回に回します", stop: "hourly" };
  return { allowed: Math.max(0, Math.min(perRun, left, budgetLeft)), note: left < perRun ? "AI読み取りの速度制限に近いため、続きは次回に回します" : "", stop: null };
}

/**
 * 実際のAI呼び出しの直前に、月額予算の予約を取る（並列ワーカー・並列バッチでも予算を超えない）。
 * 予約は見込み額（実測の平均×3、最大8円）で、今月の実費＋有効な予約＋今回の見込みが予算内のときだけ許可される。
 * 実費（ai_extraction_logs）と予約（見込み）は別の値で、予約は完了後30秒で失効する。
 */
export interface BudgetSnapshot {
  budgetJpy: number;
  costJpy: number;
  estimateJpy: number;
}
export async function budgetSnapshot(deps: CollectDeps): Promise<BudgetSnapshot | null> {
  if (deps.extractor?.engine !== "anthropic") return null;
  try {
    const b = await monthBudget(deps.db, deps.householdId);
    return { budgetJpy: b.budgetJpy, costJpy: b.costJpy, estimateJpy: reserveEstimateJpy(b.avgPerCallJpy) };
  } catch {
    return { budgetJpy: 0, costJpy: 0, estimateJpy: reserveEstimateJpy(null) }; // 取得に失敗したときは予算0として扱い、呼び出さない
  }
}
export async function reserveBudget(deps: CollectDeps, snap: BudgetSnapshot | null): Promise<{ ok: true; release: () => Promise<void> } | { ok: false }> {
  if (!snap) return { ok: true, release: async () => undefined }; // 有料のAIを使わないエンジン
  const { data, error } = await deps.db.rpc("reserve_ai_budget", { p_household: deps.householdId, p_est_jpy: snap.estimateJpy, p_month_cost_jpy: snap.costJpy, p_budget_jpy: snap.budgetJpy, p_ttl_seconds: 300 });
  if (error || !data) return { ok: false };
  const id = data as unknown as string;
  return { ok: true, release: async () => void (await deps.db.rpc("release_ai_budget", { p_id: id }).then(() => undefined, () => undefined)) };
}

export { isReady };

/** 手動編集の判定の許容時間（自動処理の更新から、最終更新までの差。これを超えたら手動編集とみなす） */
const MANUAL_EDIT_TOLERANCE_MS = 120_000;

export async function appendSourceUrl(db: Db, lotteryId: string, url: string): Promise<boolean> {
  const { data } = await db.from("lotteries").select("source_urls,updated_at,cautions_updated_at,created_at").eq("id", lotteryId).maybeSingle();
  if (!data) return false;
  const cur = data.source_urls ?? [];
  if (cur.includes(url) || cur.length >= 10) return false;
  // 抽選の確定情報には触れず、情報源URLの追加だけを行う
  // 自動処理による更新の印（cautions_updated_at）も更新する。利用者の手動編集と区別して、注意付きの抽選の自動補完（Stage 7A）を止めないため。
  // ただし、すでに手動で編集された抽選（最終更新が印より十分後）では印を更新しない（更新すると、手動編集の記録が消え、自動補完が手動の値を上書きしてしまう。Stage 9A）
  const edited = new Date(data.updated_at).getTime() - new Date(data.cautions_updated_at ?? data.created_at).getTime() > MANUAL_EDIT_TOLERANCE_MS;
  const { error } = await db.from("lotteries").update({ source_urls: [...cur, url], ...(edited ? {} : { cautions_updated_at: new Date().toISOString() }) }).eq("id", lotteryId);
  return !error;
}

interface CandidateRow {
  id: string;
  dedupe_key: string;
  source_url: string | null;
  title: string;
  draft: Json | null;
  status: string;
  fetched_at: string;
  source_id: string | null;
  lottery_id: string | null;
  attempts: number;
  job_state: string;
  kind: string;
  created_at: string;
  due_at?: string | null;
  ai_calls?: number;
  cost_jpy?: number | string;
  hold_count?: number;
  triage?: string | null;
}


/**
 * X投稿の取得済み情報（解析後も草稿に残す）。再解析で同じ投稿を再取得しないための保存で、投稿ID・投稿者・日時・本文・画像URL・引用元・リンクと、
 * 画像の扱い（見つかった／取得できた／AIへ渡した）、画像から読み取れた項目を持つ。本文は上限を設け、取得から30日を過ぎたら再取得する（queued.ts）。
 */
function xpostSnapshot(q: QueuedPayload["queued"], evidence: Partial<Record<string, { source?: string }>>, nowIso: string): Record<string, unknown> | null {
  const p = q.post;
  if (!p) return null;
  const fromImage = Object.entries(evidence).filter(([, v]) => (v?.source ?? "").startsWith("画像")).map(([k]) => k);
  return {
    id: p.id,
    username: p.username ?? "",
    ...(p.profile ? { profile: p.profile } : {}),
    createdAt: p.createdAt,
    text: safeSlice(p.text, 12_000),
    images: p.images.slice(0, 8),
    links: p.links.slice(0, MAX_EVIDENCE_LINKS),
    ...(p.quoted ? { quoted: { id: p.quoted.id, username: p.quoted.username, ...(p.quoted.profile ? { profile: p.quoted.profile } : {}), createdAt: p.quoted.createdAt, text: safeSlice(p.quoted.text, 6000), images: p.quoted.images.slice(0, 8), links: p.quoted.links.slice(0, 5) } } : {}),
    fetchedAt: nowIso,
    via: q.xVia ?? null,
    basis: q.relevanceBasis ?? null,
    imageStats: q.imageStats ?? null,
    extractedFromImage: fromImage,
  };
}

/**
 * 新方式が判断の主体のとき（2026-12 新方式の単独運用）の読み取り役。旧方式のAIを呼ばない。
 * 取得（投稿本文・リンク先・画像の参照・告知ページ）は extractFor の通常の経路で行われ、読み取りの段でこの印を返す。
 * processCandidate は印を見て、原文を保存し「新方式（AI）の判断待ち」として新方式へ渡す（旧方式の下書き・判定・費用なし）。
 */
export const COLLECT_ONLY = "__collect_only__";
export const collectOnlyExtractor: LotteryExtractor = {
  engine: "mock",
  extract: async () => {
    throw new ExtractorError("no_result", COLLECT_ONLY);
  },
};
export const isCollectOnly = (r: ExtractResult): boolean => !r.ok && r.message === COLLECT_ONLY;

/** 取得とAI読み取り(通信が中心の処理)。複数の候補を並行して実行できる。判定・登録は processCandidate が順番に行う */
async function extractFor(deps: CollectDeps, q: QueuedPayload["queued"]): Promise<ExtractResult> {
  let result: ExtractResult;
  // ---- Stage 9H-3B: 共通基盤（開発環境のみ・フラグ）。AIへ渡した入力の記録と、投稿者のXアカウント・過去の人間の判断（参考）の追加。フラグが無効なら何も変わらない
  const uni = unifiedMode();
  const hk = uni.judgment ? (deps.humanKnowledge ??= loadHumanKnowledge()) : null;
  let ctxItems: string[] = [];
  const withCtx = (text: string, profile?: XProfile, username?: string, quoted?: QuotedPost): string => {
    if (!uni.judgment) return text;
    const hints = hk ? humanHintsFor(hk, { texts: [q.title, text.slice(0, 400), profile?.name ?? ""] }) : [];
    const c = buildAiContext({
      account: profile || username ? { username, displayName: profile?.name, bio: profile?.description, location: profile?.location } : undefined,
      quotedAccount: quoted ? { username: quoted.username, displayName: quoted.profile?.name, bio: quoted.profile?.description } : undefined,
      humanHints: hints,
    });
    ctxItems = c.items;
    return c.block + text;
  };
  const baseExtractor = deps.extractor!;
  const extractor: LotteryExtractor = uni.judgment
    ? {
        engine: baseExtractor.engine,
        extract: async (req) => {
          // X投稿は取得時に参考情報を付けている。ページ・文章など、まだ付いていない入力には、過去の人間の判断（参考）だけを告知本文と区別して付ける
          const r2 = ctxItems.length === 0 && req.text ? { ...req, text: withCtx(req.text) } : req;
          q.aiInput = aiInputRecord({ kind: r2.kind, sourceUrl: r2.sourceUrl, text: r2.text, imageCount: r2.images?.length, context: ctxItems, postedOn: r2.postedOn });
          return baseExtractor.extract(r2);
        },
      }
    : baseExtractor;
  if (q.kind === "x_post" && q.post) {
    const p = q.post;
    // 本文＋添付画像（複数・縦長は分割）＋リンク先の本文を統合（単件・一括・共有と共通の処理）
    const rich = await enrichXPost(p, { fetchPage: deps.fetchPage, fetchImage: deps.fetchImage, control: deps.fetchControl });
    // 画像は「見つかった／取得できた／AIへ渡した」を別々に記録する（取得とAI解析を混同しない）
    q.imageStats = rich.stats;
    q.xVia = "api";
    // 取得できたリンク先は**全件**（以前は最初の1件だけ）。キューの行には抜粋だけを載せ、全文は side（collected-docs）で保存処理へ渡す
    if (rich.linkedPages.length) q.linkedPages = rich.linkedPages.map(toQueuedPage);
    q.linkLedger = rich.linkLedger;
    rememberFullPages(q, rich.linkedPages);
    // 保存済みの画像URLがすべて取得できない（期限切れ等）ときは、1回だけX APIで投稿を取り直す（予算の範囲内。X APIが使えなければ従来どおり再試行）
    if (rich.stats.found > 0 && rich.stats.fetched === 0 && deps.xClient && !q.refetched) {
      const inner: QueuedPayload["queued"] = { ...q, kind: "x_oembed", post: undefined, refetched: true };
      const r = await extractFor(deps, inner);
      q.post = inner.post;
      q.imageStats = inner.imageStats;
      q.xVia = inner.xVia;
      // 取り直しで得たリンク先・台帳・全文も元の項目へ戻す（以前は捨てられ、保存処理・証拠に届かなかった）
      if (inner.linkedPages?.length) q.linkedPages = inner.linkedPages;
      if (inner.linkLedger?.length) q.linkLedger = inner.linkLedger;
      if (inner.evidenceText && !q.evidenceText) {
        q.evidenceText = inner.evidenceText;
        q.evidenceVia = inner.evidenceVia;
      }
      carryFullPages(inner, q);
      return r;
    }
    // 画像が情報の中心の投稿で、画像を1枚も取得できなかったときは、本文だけで有料のAI解析をしない（後で再試行する）
    if (rich.stats.found > 0 && rich.stats.fetched === 0 && q.relevanceBasis === "image") {
      return { ok: false, kind: "image", code: "fetch_failed", message: `添付画像${rich.stats.found}枚を取得できませんでした（画像が情報の中心の投稿のため、解析を見送りました）`, suggest: "image" };
    }
    const kind = rich.images.length > 0 ? "image" : "x_url";
    const notes = rich.stats.found > 0 && rich.stats.fetched < rich.stats.found ? [`画像未取得: 添付画像${rich.stats.found}枚のうち${rich.stats.fetched}枚を取得できました`] : [];
    result = await extractFromRequest({ kind, text: withCtx(rich.text, p.profile, p.username, p.quoted), images: rich.images.length ? rich.images : undefined, sourceUrl: q.url, postedOn: p.createdAt.slice(0, 10) || undefined, now: deps.now }, kind, extractor, deps.now, notes);
  } else {
    // 一覧の情報（二次情報）。取得が制限されたページの代替解析で使う。店舗名・商品名は見出し付きで先頭に置く（AIが推測せずに済むように）
    const listText = [q.fields?.store ? `店舗: ${q.fields.store}` : "", q.fields?.product ? `商品: ${q.fields.product}` : "", q.title, q.card ?? q.context].filter(Boolean).join("\n").trim();
    // 過去に「取得制限（robots）で、一覧の文章による代替が成功」と分かっている応募サービス・ドメインは、同じ制限URLへ再アクセスせず、最初から代替で読み取る
    if (q.kind === "web_page" && listText.length >= 25) {
      const plan = await altPlanFor(deps.db, deps.householdId, q.url, deps.now).catch(() => null);
      if (plan?.skipFetch) {
        const alt = await extractFromRequest({ kind: "text", text: listText, sourceUrl: q.url, now: deps.now }, "text", extractor, deps.now, ["取得が制限されている応募先のため、まとめサイトの一覧の表示（二次情報）から読み取りました"]);
        if (alt.ok || isCollectOnly(alt)) { // 新方式の単独運用: 一覧の表示（二次情報）を原文として新方式へ渡す
          q.viaList = true;
          q.viaKind = plan.failKind;
          q.altSkipped = true;
          return alt;
        }
      }
    }
    const xRich = makeXRichFetcher({ db: deps.db, householdId: deps.householdId, client: deps.xClient, enrich: { fetchPage: deps.fetchPage, fetchImage: deps.fetchImage }, oembed: deps.fetchOembed, now: deps.now });
    const fetchXRich: typeof xRich = async (u) => {
      const r = await xRich(u);
      if (r.ok) {
        q.imageStats = { found: r.imagesFound, fetched: r.imagesUsed, sent: r.images.length };
        q.xVia = r.via;
        if (r.linkedPages?.length) {
          q.linkedPages = r.linkedPages.map(toQueuedPage);
          rememberFullPages(q, r.linkedPages);
        }
        if (r.linkLedger?.length) q.linkLedger = r.linkLedger;
        if (r.post) q.post = r.post;
        else if (r.text) {
          q.evidenceText = r.text;
          q.evidenceVia = "x_oembed";
        }
        if (uni.judgment) return { ...r, text: withCtx(r.text, (r.post as { profile?: XProfile } | undefined)?.profile, r.post?.username, r.post?.quoted) };
      }
      return r;
    };
    // 解析で実際に取得できたページの本文を、原文として保存するために控える（取得の挙動は変えない）。
    // 本番（cron）は fetchPage を注入しないため、以前は控えの包みも作られず、取得したページ本文が一度も保存されていなかった（PRODUCTION_PARITY の監査で発見: 本番の Web 候補の原文は全件が一覧カード）。
    // 既定の取得（runExtraction の既定と同じ fetchRespectingRobots）を明示して包む
    const rawFetch: NonNullable<typeof deps.fetchPage> = deps.fetchPage ?? ((u: string) => fetchRespectingRobots(u));
    const fetchPageCap: typeof deps.fetchPage = (async (u) => {
      const r = await rawFetch(u);
      if (r.ok && !q.evidenceText) {
        try {
          // 全文（保存用。リンク先と同じ上限）。候補の行には先頭だけ（buildEvidence の上限）を載せ、全文は evidence_documents へ（取得元ページ・取得時刻つき）
          const ex = extractPageText(r.body, r.finalUrl, LINKED_PAGE_MAX_CHARS);
          const t = ex.text;
          if (t.trim().length >= 8) {
            q.evidenceText = t;
            q.evidenceVia = "web_fetch";
            if (t.length >= 30) {
              // 新AIの調査と同じ整形の本文・ページの構造（受付枠・見出し・リンク・フォーム）も控える（EVIDENCE_UTILIZATION）
              const view = researchViewOf(r.body, r.finalUrl, t, deps.now);
              addFullPage(q, { url: u.slice(0, 500), finalUrl: r.finalUrl.slice(0, 500), title: ex.title.slice(0, 200), text: t, truncated: r.truncated || ex.truncated, fetchedAt: deps.now.toISOString(), depth: 0, origins: ["post"], ...(view ? { view } : {}) });
            }
          }
        } catch {
          /* 保存用の控えに失敗しても解析は続ける */
        }
      }
      return r;
    });
    result = await runExtraction({ kind: q.kind === "x_oembed" ? "x_url" : "url", url: q.url }, { extractor, now: deps.now, fetchPage: fetchPageCap, fetchX: deps.fetchOembed, fetchXRich });
    // 取得が制限された外部ページ（ロボット制限）は回避しない。代わりに、取得できたまとめサイトの一覧の表示（二次情報）から読み取る
    if (!result.ok && result.code === "fetch_failed" && q.kind === "web_page" && ["robots", "js_render"].includes(classifyFailure(result.message).kind) && listText.length >= 25) {
      const alt = await extractFromRequest({ kind: "text", text: listText, sourceUrl: q.url, now: deps.now }, "text", extractor, deps.now, ["取得が制限されたページのため、まとめサイトの一覧の表示（二次情報）から読み取りました"]);
      if (alt.ok || isCollectOnly(alt)) { // 新方式の単独運用: 一覧の表示（二次情報）を原文として新方式へ渡す
        q.viaList = true;
        q.viaKind = classifyFailure(result.message).kind;
        result = alt;
      }
    }
  }
  return result;
}

interface Outcome {
  usedAi: boolean;
  registered: boolean;
  /** AIの呼び出し自体の失敗（連続失敗の自動停止の判定に使う） */
  aiFailed: boolean;
}

/**
 * 投稿者のXアカウント（表示名・プロフィール）から系列・店舗・所在地を特定する（Stage 6H）。
 * まとめアカウントの投稿は引用元（公式）の投稿者を対象にする。特定できた対応は保存し、次回以降に再利用する。特定できなければ null。
 */
async function identifyPostAuthor(deps: CollectDeps, data: AppData, q: QueuedPayload["queued"], author: string | null): Promise<AccountIdentity | null> {
  const post = q.post;
  const ids = (deps.xIdentities ??= await loadXIdentities(deps.db, deps.householdId));
  // 確定済みの対応は、アカウントID(固定)を最優先し、なければユーザー名で探す（Stage 6N）
  const run = (username: string, profile: XProfile | undefined, uid?: string) => identifyAccount({ username, profile, chains: data.chains, stores: data.stores, saved: (uid ? ids.get(`id:${uid}`) : undefined) ?? ids.get(username) ?? null });
  const isAgg = (u: string) => !!deps.sourceCtx?.aggregatorAccounts && [...deps.sourceCtx.aggregatorAccounts].some((a) => a.toLowerCase() === u);
  let id = author && !isAgg(author) ? run(author, post?.profile, post?.authorId) : null;
  const quotedUser = post?.quoted?.username ? normUsername(post.quoted.username) : "";
  if ((!id || id.kind === "aggregator" || id.kind === "unknown") && quotedUser && !isAgg(quotedUser)) {
    const qi = run(quotedUser, post?.quoted?.profile);
    if (qi.kind === "store" || qi.kind === "chain") id = qi;
  }
  if (!id || (id.kind !== "store" && id.kind !== "chain")) return null;
  const uid = id.username === author ? post?.authorId : undefined;
  if (id.storeBasis !== "saved" && (await saveXIdentity(deps.db, deps.householdId, id, ids.get(id.username), uid))) {
    if (uid) ids.set(`id:${uid}`, { username: id.username, chainName: id.chainName, storeName: id.storeName, chainId: id.chainId, storeId: id.storeId, prefecture: id.prefecture, basis: id.prefectureBasis || "name" });
    ids.set(id.username, { username: id.username, chainName: id.chainName, storeName: id.storeName, chainId: id.chainId, storeId: id.storeId, prefecture: id.prefecture, basis: id.prefectureBasis || "name" });
  }
  return id;
}

/** Stage 9C: 複数の根拠（表示名・ユーザーID・プロフィール・投稿本文・公式サイト）の照合で、アカウントから系列・店舗を特定する。特定できなければ元の結果をそのまま返す */
function corroborateIdentity(base: AccountIdentity | null, author: string | null, q: QueuedPayload["queued"], data: AppData): AccountIdentity | null {
  if (!author || base?.kind === "aggregator") return base;
  const profile = q.post?.profile ?? q.post?.quoted?.profile;
  const bio = profile?.description ?? "";
  const urlRe = /https?:\/\/[^\s)）]+/g;
  const siteUrls = [...(bio.match(urlRe) ?? []), ...(q.post?.text?.match(urlRe) ?? [])];
  const r = corroborateAccount({ username: author, displayName: profile?.name ?? "", bio, siteUrls, postText: q.post?.text ?? q.post?.quoted?.text ?? "", chains: data.chains, stores: data.stores });
  if (!r.chainId) return base;
  // 既に表示名から系列と店舗を特定できているものは、そのまま使う
  if (base && (base.kind === "store" || base.kind === "chain") && base.chainId && (base.storeName || !r.storeName) && base.chainId === r.chainId) return base;
  if (base && base.chainId && base.chainId !== r.chainId) return base; // 食い違うときは新しい根拠を採用しない
  const st = r.storeId ? data.stores.find((x) => x.id === r.storeId) : undefined;
  return {
    username: author,
    displayName: profile?.name ?? "",
    kind: r.storeId ? "store" : "chain",
    chainName: r.chainName,
    storeName: r.storeName,
    chainId: r.chainId,
    storeId: r.storeId,
    prefecture: st?.prefecture ?? base?.prefecture ?? "",
    prefectureBasis: st?.prefecture ? "master" : (base?.prefectureBasis ?? ""),
    storeBasis: r.storeId ? "master" : "name",
    notes: [...(base?.notes ?? []), `複数の根拠から特定: ${describeEvidence(r)}`, ...r.notes],
  };
}

/** 登録した抽選の店舗の都道府県が空のとき、確実な根拠のある都道府県だけを補う（既に入っている値は変えない） */
async function fillStorePrefecture(db: Db, lotteryId: string, pref: string): Promise<void> {
  if (!pref || !PREFECTURE_LIST.includes(pref)) return;
  const { data } = await db.from("lotteries").select("store_id").eq("id", lotteryId).maybeSingle();
  if (!data?.store_id) return;
  await db.from("stores").update({ prefecture: pref }).eq("id", data.store_id).eq("prefecture", "").neq("sales_kind", "online_only");
}

/**
 * Stage 9Z: 初回収集で取得できた原文（投稿本文・一覧のカード）を、last_good.evidence に保存する（AIの抽出結果とは別。取得日時・取得方法つき）。
 * 取得できなかった・原文が無い場合は何も足さない（保存済みとして扱わない）。保存に失敗しても収集は止めない。
 */
export function evidenceFields(url: string, q: QueuedPayload["queued"], nowIso: string, prior: StoredEvidence | null, extraction?: Parameters<typeof imageReadingsFromExtraction>[0]): { evidence?: StoredEvidence } {
  try {
    const st = q.imageStats;
    const ev = buildEvidence({ url, kind: q.kind, ...(q.card ? { card: q.card } : {}), context: q.context, ...(q.post ? { post: q.post } : {}), ...(q.xVia ? { xVia: q.xVia } : {}), ...(q.viaList ? { viaList: true } : {}), ...(q.evidenceText ? { fetchedText: q.evidenceText, fetchedVia: q.evidenceVia ?? "web_fetch" } : {}), ...(q.linkedPages?.length ? { linkedPages: q.linkedPages } : {}), ...(q.linkLedger?.length ? { linkLedger: q.linkLedger } : {}), ...imageEvidence(q, nowIso, extraction), ...(st ? { imageStatus: st.found === 0 ? "none" : st.fetched === 0 ? "not_fetched" : st.fetched < st.found ? "partial" : "fetched" } : {}) }, nowIso);
    if (!ev) return prior ? { evidence: prior } : {};
    // 本文が正規化（残り日数・閲覧数・受付中の表示など）の範囲でしか変わっていなければ、前回の本文・ハッシュを保つ。
    // 以前は一覧カードの表示の小さな変化で毎回ハッシュが変わり、本番シャドーが同じ候補を1日に何度も有料で再評価していた（PRODUCTION_PARITY: 3候補で14〜19回・約86円）
    const same = prior && prior.text && normalizeForHash(prior.text) === normalizeForHash(ev.text) ? { text: prior.text, hash: prior.hash, truncated: prior.truncated } : {};
    return { evidence: carryOverRechecked({ ...ev, ...same }, prior) };
  } catch {
    return prior ? { evidence: prior } : {};
  }
}

/** Stage 10K: 収集時の解析（AI）が画像から読み取った根拠と、元画像への参照（公開URL）。画像は保存しない・再解析しない。画像の読み取りが無ければ何も足さない */
function imageEvidence(q: QueuedPayload["queued"], nowIso: string, extraction?: Parameters<typeof imageReadingsFromExtraction>[0]): { imageReadings?: ReturnType<typeof imageReadingsFromExtraction>; imageRefs?: string[] } {
  const imageReadings = imageReadingsFromExtraction(extraction, nowIso);
  const refs = [...(q.post?.images ?? []), ...(q.post?.quoted?.images ?? [])].filter((u) => typeof u === "string" && u.startsWith("https://"));
  // 画像への参照（公開URLだけ。画像そのものは保存しない）は、収集時の解析が画像から読み取れたかに関係なく残す。
  // 以前は読み取りがあるときだけ保存しており、本番では参照が1件も残らず、新AIの画像の道具が常に「画像なし」だった（PRODUCTION_PARITY の監査で発見: 画像つき91件・参照0件）
  return { ...(imageReadings.length ? { imageReadings } : {}), ...(refs.length ? { imageRefs: refs.slice(0, MAX_IMAGE_REFS) } : {}) };
}

/** 読み取り結果の判定と記録。処理状態(job_state)・試行回数・次回実行時刻・エラーをDBに残す */
async function processCandidate(deps: CollectDeps, data: AppData, cond: CollectionConditions, autoRegister: boolean, c: CandidateRow, q: QueuedPayload["queued"], result: ExtractResult, rules: ExclusionRule[] = [], userRules: UserRule[] = [], shadowCapture?: LegacyCapture): Promise<Outcome> {
  const { db } = deps;
  const nowIso = deps.now.toISOString();
  const clear = { lease_until: null, locked_by: null };
  // 実施した取得方法・元の情報源と応募サービスのホスト・最後に取得できた情報（内部ログ。設定画面には出さない）
  const methods = [q.kind === "x_post" ? "X投稿" : q.kind === "x_oembed" ? "X埋め込み" : "直接取得", ...(q.viaList ? ["一覧の表示（二次情報）"] : [])];
  const originHost = hostOf(c.source_url ?? q.url);
  // Phase 2: 取得した全文（投稿本文・リンク先の全ページ）を evidence_documents へ保存する（新AI機能が有効な開発環境だけ。失敗しても収集は止めない）
  {
    // 投稿本文だけを post として保存する。Web候補の取得したページ本文は、取得元ページ（page・URL・取得時刻つき）として控えた全文から保存する（投稿と混同しない）
    const postText = q.post?.text ? [q.post.text, q.post.quoted?.text ? `（引用元）${q.post.quoted.text}` : ""].filter(Boolean).join("\n") : q.evidenceVia === "x_oembed" ? (q.evidenceText ?? null) : null;
    await storeCollectedEvidence({ db, householdId: deps.householdId, candidateId: c.id, queued: q, postUrl: c.source_url ?? q.url, postText, nowIso });
    // 時間・予算・ホスト制限で取得しなかったリンクは、耐久的な再調査タスクとして残す（開発限定。別の実行で再取得して候補の証拠へ戻す）
    // 公開画像の安全な取得・検査（解析はしない＝費用0。開発限定・IMAGE_INTAKE=on のときだけ）。新AIの調査へ「取得・検査済み／未解析の理由」を受け渡す
    await intakeCollectedImages({ db, householdId: deps.householdId, candidateId: c.id, imageRefs: [...(q.post?.images ?? []), ...(q.post?.quoted?.images ?? [])], ...(deps.fetchControl?.throttle ? { gate: deps.fetchControl.throttle } : {}), ...(deps.fetchControl?.budget ? { budget: deps.fetchControl.budget } : {}), ...(deps.fetchControl?.shouldCancel ? { shouldCancel: deps.fetchControl.shouldCancel } : {}) });
    await maybeEnqueueLinkRechecks({ db, householdId: deps.householdId, candidateId: c.id, ledger: q.linkLedger as never, now: deps.now });
  }
  // 以前に保存した原文は、今回の取得で原文が得られなくても消さない（再確認・再解析で last_good が上書きされるため）
  const priorEvidence = evidenceFromLastGood((await db.from("collection_candidates").select("last_good").eq("id", c.id).maybeSingle()).data?.last_good);
  const evSaved = evidenceFields(c.source_url ?? q.url, q, nowIso, priorEvidence, result.ok ? result.extraction : undefined);
  // シャドーの投入は、保存した証拠のハッシュで行う（前回から実質的に変わっていなければ同じハッシュ＝二重に投入されない）
  // EVIDENCE_UTILIZATION: 本文に加え、リンク先ページ・画像の参照の変化でも新しいジョブになる（本文が同じでも新しい証拠が新AIへ届く）
  const jobHash = shadowJobHash(evSaved.evidence);
  if (jobHash) (q as { savedEvidenceHash?: string }).savedEvidenceHash = jobHash;
  const trace: Record<string, unknown> = { fetch_methods: methods, origin_host: originHost, service_host: hostRole(originHost) === "apply_service" ? originHost : null, last_good: { title: q.title.slice(0, 120), context: (q.card ?? q.context).slice(0, 300), hints: q.hints ?? null, ...evSaved } };
  // この候補で使ったAI回数・費用（収集結果の集計に使う。logAi のあとで設定）
  let acct: Record<string, unknown> = { ...trace };
  // 完了(completed/skipped/review)の記録。結果(status)は従来どおり別に持つ
  const finish = async (jobState: "completed" | "skipped" | "review", patch: Record<string, unknown>, stat?: StatDelta) => {
    await db
      .from("collection_candidates")
      .update(deepClean({ ...patch, ...acct, job_state: jobState, completed_at: nowIso, resolved_at: nowIso, last_error: null, analyzed_version: PROMPT_VERSION, last_checked_at: nowIso, ...clear }) as never)
      .eq("id", c.id);
    if (stat) await bumpStats(db, deps.householdId, deps.now, stat);
  };
  // 失敗: 一時的なものは指数バックオフで再試行(15分→1時間→4時間)。上限・永続エラーは隔離する(無限に再解析しない)
  const fail = async (message: string) => {
    const external = q.kind === "web_page"; // まとめサイトの一覧から辿った外部ページ
    const cls = classifyFailure(message, { external });
    const delay = cls.permanent ? null : backoffMs(c.attempts);
    // 受付終了後の取得失敗は、失敗ではなく「受付終了」として除外する（失敗件数に数えず、原因は記録する）
    // 新方式が主体のときは、旧方式の締切（推定）で除外しない（取得の失敗は従来どおり再試行・要確認にする）
    const lapsed = legacyMayDecide(deps.decisionEngine) && c.due_at ? new Date(c.due_at).getTime() < deps.now.getTime() : false;
    // 取得困難の記録（原因・回数・最終確認日・代替取得の成否）。代替の取得方法（一覧の表示）を試した結果も残す
    if (!lapsed && (delay === null || cls.permanent)) await recordHardSource(db, deps.householdId, deps.now, { url: c.source_url ?? q.url, failKind: cls.kind, alt: q.viaList === undefined && cls.permanent ? { source: "list_text", ok: false } : undefined });
    if (lapsed) {
      await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", fail_kind: "expired", triage: "auto_exclude", triage_reason: "受付終了のため自動で除外しました", reasons: ["受付終了のため取得しませんでした（応募締切を過ぎています）", `取得の失敗理由: ${FAIL_KIND_LABEL[cls.kind]}`], last_error: message.slice(0, 300), completed_at: nowIso, resolved_at: nowIso, ...acct, ...clear }).eq("id", c.id);
      await bumpStats(db, deps.householdId, deps.now, { excluded: 1 });
    } else if (delay === null) {
      // 即時の再試行を使い切った／再試行しても変わらない失敗。恒常的でなければ長い間隔の保留（自動再調査）に、締切が近い・代替も無い場合は要手動確認へ
      const hd = decideHold({ now: deps.now, dueAt: c.due_at ? new Date(c.due_at) : null, gaps: [message], holdCount: c.hold_count ?? 0, failKind: cls.kind, altTried: cls.permanent, important: !!q.memoId });
      if (hd.triage === "auto_retry") {
        await db.from("collection_candidates").update({ status: "pending", job_state: "retry", attempts: 0, fail_kind: cls.kind, reasons: [message, `原因: ${FAIL_KIND_LABEL[cls.kind]}`, hd.reason], last_error: message.slice(0, 300), ...triagePatch(hd, c, deps.now), ...acct, ...clear }).eq("id", c.id);
      } else if (hd.triage === "auto_exclude" && legacyMayDecide(deps.decisionEngine)) {
        await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", fail_kind: "expired", reasons: [hd.reason], last_error: message.slice(0, 300), completed_at: nowIso, resolved_at: nowIso, ...triagePatch(hd, c, deps.now), ...acct, ...clear }).eq("id", c.id);
        await bumpStats(db, deps.householdId, deps.now, { excluded: 1 });
      } else {
        await db.from("collection_candidates").update({ status: "failed", job_state: "failed", fail_kind: cls.kind, reasons: [message, `原因: ${FAIL_KIND_LABEL[cls.kind]}`, hd.reason], last_error: message.slice(0, 300), completed_at: nowIso, ...triagePatch(hd, c, deps.now), ...acct, ...clear }).eq("id", c.id);
        await bumpStats(db, deps.householdId, deps.now, { failed_jobs: 1 });
      }
    } else {
      await db
        .from("collection_candidates")
        .update({ status: "pending", job_state: "retry", fail_kind: cls.kind, reasons: [message, `再試行待ち（${c.attempts}/${MAX_ATTEMPTS}回目の失敗。原因: ${FAIL_KIND_LABEL[cls.kind]}）`], last_error: message.slice(0, 300), next_run_at: new Date(deps.now.getTime() + delay).toISOString(), ...acct, ...clear })
        .eq("id", c.id);
    }
  };

  // 2026-12: 新方式の単独運用。旧方式のAIは呼んでいない（取得と原文の保存だけ）。新方式の判断を待つ（ジョブの投入は呼び出し側）
  if (isCollectOnly(result)) {
    const collectedOnly = { at: nowIso, kind: q.kind };
    // 登録済みの抽選の再確認（候補に抽選が結び付いている）は、候補の状態（登録済み・重複）と、それまでの記録（自動の確定など）を変えない。既存の確定値は自動で変えない
    if (c.lottery_id) {
      const { queued: _q, ...prev } = ((c.draft as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
      void _q;
      await finish("review", { reasons: ["再確認: 内容の変更を取得しました（新方式（AI）の判断待ち・既存の抽選は変更していません）"], draft: { ...prev, collectedOnly } as unknown as Json });
    } else await finish("review", { status: "pending", reasons: ["新方式（AI）の判断待ち"], draft: { collectedOnly } as unknown as Json }, { review_added: 1 });
    return { usedAi: false, registered: false, aiFailed: false };
  }
  const callCost = await logAi(deps, result, q.url, q.reason ?? "initial").catch(() => 0);
  if (result.ok || result.code !== "fetch_failed") acct = { ...trace, ai_calls: (c.ai_calls ?? 0) + 1, cost_jpy: Math.round(((Number(c.cost_jpy) || 0) + callCost) * 10000) / 10000 };
  if (!result.ok) {
    if ((result.code === "not_lottery" || result.code === "nothing_found") && !legacyMayDecide(deps.decisionEngine)) {
      // 新方式が主体: 旧方式の「抽選ではない」で候補を閉じない（新方式が原文から判断する）
      await finish("review", { status: "pending", reasons: ["新方式（AI）の判断待ち（旧方式の読み取りでは抽選の告知と判断できませんでした）"], draft: null }, { review_added: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    if (result.code === "not_lottery" || result.code === "nothing_found") {
      await finish("skipped", { status: "excluded", reasons: ["抽選の告知とは判断できませんでした"], draft: null }, { excluded: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    await fail(result.message);
    return { usedAi: result.code !== "fetch_failed", registered: false, aiFailed: result.code === "ai_failed" || result.code === "rate_limited" };
  }

  // 公式Xアカウントの対応づけ（利用者が登録したものだけ）。告知から読み取れなかった系列/店舗だけを補い、食い違いは上書きせず注意にする
  const author = q.post?.username ? normUsername(q.post.username) : usernameFromPostUrl(q.url);
  // Xアカウントの表示名・プロフィールから、系列・店舗・所在地を特定する（Stage 6H）。まとめアカウントの投稿は、引用元（公式）の投稿者を見る。告知から読み取れた項目は上書きしない
  // Stage 9H-3E（フラグ有効時のみ）: 過去の人間の評価で系列名と確認された名称は、表示名から系列・店舗を読み取る手がかりに加える（マスターには登録しない仮の系列。参考であり、今回の告知で確定する）。従来はマスターに無い系列（ガンリュウなど）を表示名から特定できなかった
  const dataI = unifiedMode().judgment && deps.humanKnowledge ? { ...data, chains: [...data.chains, ...knownChainNames(deps.humanKnowledge).filter((n) => !data.chains.some((x) => chainCanonicalKey(x.name) === chainCanonicalKey(n))).map((n) => ({ id: `human:${n}`, name: n, provisional: true }) as Chain)] } : data;
  const idn0 = await identifyPostAuthor(deps, dataI, q, author);
  // Stage 9C: 表示名だけで系列・店舗を決められないときは、ユーザーID・プロフィール・投稿本文・公式サイトの根拠を照合して補う（根拠が不十分なら店舗不明のまま登録する）
  const idn = corroborateIdentity(idn0, author, q, dataI);
  // Xユーザー名（@Rises_eStore など）をそのまま系列名にしない。表示名とマスター（正式名称・別名）で決め、特定できなければ空のまま確認待ちにする（Stage 6N）
  const ex0 = author ? { ...result.extraction, chainName: dropUsernameChain(result.extraction.chainName, author, data.chains) } : result.extraction;
  const idHint = idn ? identityHint(ex0, idn) : null;
  let baseEx = idHint ? { ...ex0, chainName: idHint.chainName, storeName: idHint.storeName, prefecture: idHint.prefecture } : ex0;
  const chainWarn: string[] = [];
  if (author && !baseEx.chainName.trim()) {
    const xc = resolveXChain({ extracted: "", username: author, displayName: q.post?.profile?.name ?? q.post?.quoted?.profile?.name ?? "", saved: deps.xIdentities?.get(author) ?? null, chains: dataI.chains });
    if (xc.chainName) baseEx = { ...baseEx, chainName: xc.chainName };
    else chainWarn.push(...xc.warnings);
  }
  // Stage 9H-3G（フラグ有効時のみ）: 系列名を、登録済みの系列マスターと人間が確定した別名に合わせる（表記揺れ・別名のみ。似た名前の別系列は寄せず、候補を注意で示す）
  let chainResolveNote = "";
  // 9H-3F相当との比較用（9H-3I）: COLLECT_FORM_INFERENCE=off で、9H-3G・3Hの系列名の解決・店舗選択式の推定を無効にする（既定は有効）
  const formOn = unifiedMode().judgment && process.env.COLLECT_FORM_INFERENCE !== "off";
  if (formOn && baseEx.chainName.trim()) {
    const cr = resolveChainName({ name: baseEx.chainName, masters: data.chains, human: deps.humanKnowledge });
    if (cr.changed) {
      baseEx = { ...baseEx, chainName: cr.name };
      chainResolveNote = cr.note;
    } else if (cr.source === "none" && cr.candidates.length > 0) chainWarn.push(cr.note);
  }
  // ---- Stage 9H-3B: 共通基盤（開発環境のみ・フラグ）。AIの読み取りを案件ファイルとして記録し、調査が必要かを判定する。
  // 調査が有効で必要なら、調査結果をこの入口（buildDraft の前）で合流させる。以降の店舗選択式の判定・重複・登録判定は既存の経路のまま。フラグが無効なら何もしない
  const uni = unifiedMode();
  const aiCase = uni.judgment ? caseFromExtraction(result.extraction, c.id, { url: q.url, at: nowIso, kind: q.viaList ? "list_site" : undefined, tier: "secondary" }) : null;
  let invState: InvestigationState | null = null;
  const explained: Partial<Record<CaseFieldKey, { by: Actor; reason: string }>> = {};
  const invDecisions: DecisionRecord[] = [];
  let invUnreflected: UnreflectedInfo[] = [];
  let invCase: CaseFile | null = null;
  let integration: IntegrationResult | null = null;
  if (aiCase) {
    const accountNote = idn ? `Xアカウントから特定（${idn.kind}・${idn.notes[0] ?? "表示名・プロフィール"}）` : "";
    if (accountNote && baseEx.chainName !== result.extraction.chainName) explained.chain = { by: "master", reason: accountNote };
    if (accountNote && baseEx.storeName !== result.extraction.storeName) explained.store = { by: "master", reason: accountNote };
    invState = investigationNeeds(caseFromExtraction(baseEx, c.id, { url: q.url, at: nowIso, kind: q.viaList ? "list_site" : undefined, tier: "secondary" }), { fetchRestricted: !!q.viaList });
    // 正常と判断された案件の抜き取り再確認（9H-3D）: 対象判定は常に記録する。実行は COLLECT_SPOTCHECK_EXECUTE=on（開発環境・調査が有効）のときだけ。既定は実行しない
    if (!invState.needed) {
      const rate = spotCheckRate();
      const eligible = spotCheckEligible(c.id, rate);
      const execute = eligible && uni.investigate && process.env.COLLECT_SPOTCHECK_EXECUTE === "on";
      invState = { ...invState, ...(execute ? { needed: true, reasons: [{ code: "spot_check" as const, detail: "抜き取り再確認（正常と判断された案件の一部）" }] } : {}), spotCheck: { rate, eligible, executed: execute } };
    }
    // 同じ抽選の別の候補（確認待ち・追跡中の候補。Xの投稿・まとめ・応募ページなど別々に収集された記載）。統合処理が同一抽選かを判定し、同一と確認できたものだけ統合する（9H-3E）
    const sibKey = baseEx.chainName ? chainCanonicalKey(baseEx.chainName) : "";
    const sctxS = (deps.sourceCtx ??= await loadSourceCtx(db, deps.householdId).catch(() => ({ officialAccounts: new Set<string>(), aggregatorAccounts: new Set<string>(), listHosts: new Set(["pokeso.jp", "torecabiyori.com"]) })));
    const siblings: IntegrationInput[] = sibKey
      ? (await loadOpen(db, deps.householdId, sctxS).catch((): OpenLite[] => []))
          .filter((o) => o.id !== c.id && chainCanonicalKey(o.input.chain.name) === sibKey)
          .slice(0, 6)
          .map((o) => ({ id: o.id, label: `候補 ${o.id.slice(0, 6)}（${o.source.kind}）`, caseFile: caseFromOpen(o) }))
      : [];
    // 統合した結果を、抽出結果・応募単位の判定の入力・判断の記録へ反映する（調査結果があればそれも一緒に統合する）
    const applyIntegrated = (inv: CaseFile) => {
      // 3方式の比較（9H-3F）のB方式: 同じ調査結果を、従来の合流規則（統合処理を使わない）で反映する。既定は統合処理
      const m = deps.mergeMode === "legacy" ? { ...applyCaseFileLegacy(baseEx, inv, { humanLocked: [] }), integration: null as IntegrationResult | null } : applyCaseFileToExtraction(baseEx, inv, { humanLocked: [], siblings, sourceUrl: q.url });
      baseEx = m.extraction;
      // 応募単位（店舗選択式か）と選べる店舗は、あとの応募単位の判定（decideApplyUnit）が `result.extraction` から読むため、統合の判断をそちらにも渡す（渡さないと調査の判断が判定に届かない）
      const okRes = result as Extract<ExtractResult, { ok: true }>;
      result = { ...okRes, extraction: { ...okRes.extraction, applyUnit: m.extraction.applyUnit, selectableStoreNames: m.extraction.selectableStoreNames } };
      invDecisions.push(...inv.decisions, ...m.decisions);
      invUnreflected = m.unreflected;
      invCase = inv;
      integration = m.integration;
      for (const d of m.decisions) if (d.kind === "adopted" || d.kind === "changed") explained[d.field as CaseFieldKey] = { by: "investigation", reason: d.reason };
      return m;
    };
    if (uni.investigate && invState.needed) {
      // 調査エージェントへ渡す参考情報（過去の人間の判断・確認済みの公式Xアカウント・系列の傾向）。すべて参考で、今回の告知を優先する
      const chainKey = chainCanonicalKey(baseEx.chainName);
      const accounts = [...(deps.xLinks?.values() ?? [])]
        .map((l) => ({ l, chain: data.chains.find((x) => x.id === l.chainId)?.name, store: data.stores.find((x) => x.id === l.storeId)?.name }))
        .filter((a) => chainKey && a.chain && chainCanonicalKey(a.chain) === chainKey)
        .map((a) => ({ username: a.l.username, role: a.l.role, chain: a.chain, store: a.store }));
      const sctx0 = (deps.sourceCtx ??= await loadSourceCtx(db, deps.householdId).catch(() => ({ officialAccounts: new Set<string>(), aggregatorAccounts: new Set<string>(), listHosts: new Set(["pokeso.jp", "torecabiyori.com"]) })));
      const classify = { officialHosts: await officialHostsFor(db, deps.householdId, baseEx.chainName).catch(() => [] as string[]), officialAccounts: accounts.map((a) => a.username.toLowerCase()), aggregatorHosts: [...sctx0.listHosts], aggregatorAccounts: [...sctx0.aggregatorAccounts] };
      const traits = (knowledgeFor(baseEx.chainName)?.traits ?? []).map((t) => t.note);
      const humanHints = buildReferencePacket({ humanHints: deps.humanKnowledge ? humanHintsFor(deps.humanKnowledge, { chain: baseEx.chainName, texts: [q.title] }) : [], chainTraits: traits, officialAccounts: accounts });
      // 調査の失敗・時間切れ・例外は、確認済みの情報を失わず従来の経路へ戻す（結果が無ければ何も合流しない）
      const resp = await withTimeout(
        Promise.resolve((deps.investigate ?? runInvestigation)({ candidateId: c.id, url: q.url, title: q.title, extraction: baseEx, needs: invState, humanHints, humanLocked: [], classify, account: author ? { username: author, displayName: q.post?.profile?.name } : undefined })).catch(() => ({ skipped: "error" }) as { skipped: string }),
        INVESTIGATION_TIMEOUT_MS,
        () => ({ skipped: "timeout" }) as { skipped: string },
      );
      if ("caseFile" in resp) {
        // 9H-3S-2: 調査で確認できた系列・商品の表記を、情報源・根拠つきで名寄せ機構へ渡す（根拠が十分な別名は自動登録、足りなければ関連候補）。失敗しても収集は止めない
        void import("@/lib/server/master-identity/case-learning").then((m) => m.learnFromCaseFile(db, deps.householdId, resp.caseFile)).catch(() => undefined);
        const m = applyIntegrated(resp.caseFile);
        invState = { ...invState, executed: true, outcome: { applied: m.applied, held: m.held, unreflected: m.unreflected.length, stopReason: resp.stopReason } };
      } else invState = { ...invState, skipped: resp.skipped };
    } else if (invState.needed) invState = { ...invState, skipped: uni.investigate ? "no_need" : "investigate_flag_off" };
    // 調査をしない・できない場合でも、同じ抽選の別の候補があれば統合する
    if (siblings.length > 0 && !invCase && deps.mergeMode !== "legacy") applyIntegrated(emptyCase(c.id, nowIso));
  }
  const hint = author ? applyAccountHint(baseEx, deps.xLinks?.get(author), data) : null;
  const draft = buildDraft(hint?.extraction ?? baseEx, data, { sourceUrl: q.url });
  draft.warnings.push(...chainWarn);
  if (hint && hint.warnings.length > 0) draft.warnings.push(...hint.warnings);
  if (idn && idn.notes.length > 0 && idn.storeBasis === "ambiguous") draft.warnings.push(...idn.notes);
  // 自動収集は要チェックにせず、応募記録も作らない
  const input: LotteryInput = { ...draft.input, isManaged: false, applications: [], sourceUrls: [...new Set([...(draft.input.sourceUrls ?? []), q.url])].slice(0, 10) };
  // ---- 読み取れなかった項目を、まとめサイトの一覧の表示（二次情報）で補う。補った項目は根拠として明示し、確定情報とは区別する
  const secondary: string[] = [...(hint?.used ?? []), ...(idHint?.used ?? [])];
  // Stage 9C: AIの応募単位の読み取りと、固定ロジックの構造検査を突き合わせて抽選形態を決める。AIの判断を根拠なく上書きせず、変更は trace に残す
  const traceSteps: TraceStep[] = [];
  let formEstimate: FormInference | null = null;
  /** 店舗選択式の判断の構造化した記録（確認済み／推定／不明。警告文から推測しないため。9H-3I）。評価・学習はこの値を参照する */
  let formJudgment: Record<string, unknown> | null = null;
  /** 商品の根拠（出どころ）の記録と、情報源と商品の整合性の判定（9H-3J）。確定候補にできない理由があれば確認待ちにする */
  let provenance: ProvenanceAssessment | null = null;
  const pushTrace = (s: TraceStep) => {
    const n = addTrace(traceSteps, s);
    traceSteps.length = 0;
    traceSteps.push(...n);
  };
  pushTrace({ stage: "ai", field: "unit", value: result.extraction.applyUnit ?? "unknown", by: "ai" });
  if (chainResolveNote) pushTrace({ stage: "match", field: "chain", value: baseEx.chainName, by: "master", note: chainResolveNote });
  pushTrace({ stage: "ai", field: "store", value: result.extraction.storeName || "(なし)", by: "ai" });
  pushTrace({ stage: "match", field: "store", value: `${draft.summary.store}:${input.store.name || "(なし)"}`, by: "master" });
  const chainKnow = knowledgeFor(input.chain.name);
  const formTexts = [q.title, q.context, q.card, q.post?.text, input.conditionsText].filter((x): x is string => typeof x === "string");
  const unitDecision = decideApplyUnit({ aiUnit: result.extraction.applyUnit, storeMode: input.storeMode ?? "fixed", texts: formTexts, sourceUrls: input.sourceUrls ?? [], requirementTags: input.requirementTags, knowledge: chainKnow, perStorePages: hasSiblingStorePages(input, data.lotteries), selectableStoreCount: result.extraction.selectableStoreNames?.length ?? 0 });
  pushTrace({ stage: "form", field: "form", value: unitDecision.form, by: unitDecision.by === "ai" ? "ai" : "fixed", note: unitDecision.notes.join(" / ") || undefined });
  if (unitDecision.form === "store_select" && input.storeMode !== "select_on_apply") {
    const ph = data.stores.find((s) => s.chainId === input.chain.id && s.name === SELECT_STORE_PLACEHOLDER);
    const known = input.store.name.trim() && input.store.name !== SELECT_STORE_PLACEHOLDER ? [{ name: input.store.name, prefecture: input.store.prefecture ?? "" }] : [];
    const listed = (result.extraction.selectableStoreNames ?? []).map((n) => ({ name: n, prefecture: "" }));
    input.storeMode = "select_on_apply";
    input.selectableStores = [...(input.selectableStores ?? []), ...known, ...listed].filter((s, i, a) => a.findIndex((x) => x.name === s.name) === i).slice(0, 60);
    input.store = { id: ph?.id ?? null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" };
    draft.summary.store = ph ? "exact" : "none";
    secondary.push(`応募時に店舗を選ぶ抽選として登録します（${unitDecision.by === "ai" ? "AIの読み取り" : "告知の構造の根拠"}${unitDecision.notes.length ? `: ${unitDecision.notes[0].slice(0, 80)}` : ""}）`);
    pushTrace({ stage: "fixed", field: "store", value: "select_on_apply", by: unitDecision.by, note: "店舗は応募者が応募時に選ぶ（店舗不明として扱わない）" });
  }
  // 応募時に店舗を選ぶ抽選（トレカキャピタル・一部のLivePocketなど）: 店舗を決めず「応募時に店舗選択」として登録する（Stage 6N）
  if (!input.store.id && (!input.store.name.trim() || input.store.name === SELECT_STORE_PLACEHOLDER) && detectStoreSelect({ texts: [q.title, q.context, q.card, q.post?.text, input.conditionsText], chainName: input.chain.name })) {
    const ph = data.stores.find((s) => s.chainId === input.chain.id && s.name === SELECT_STORE_PLACEHOLDER);
    input.storeMode = "select_on_apply";
    input.store = { id: ph?.id ?? null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" };
    draft.summary.store = ph ? "exact" : "none";
    secondary.push("応募時に店舗選択（店舗は応募者が応募時に選びます）");
    // Stage 9H-3B: AIの応募単位を固定ロジックが変えた理由を記録する（従来は記録なしで店舗選択式にしていた。判断履歴のフラグが有効なときだけ記録し、無効時の保存内容は従来と同一）
    if (unifiedMode().judgment) pushTrace({ stage: "fixed", field: "form", value: "store_select", by: "fixed", note: `AIの応募単位は「${result.extraction.applyUnit ?? "unknown"}」だが、店舗を特定できず、告知に店舗選択の構造の記載があるため店舗選択式にした` });
  } else if (input.storeMode !== "select_on_apply" && input.store.id) {
    // 8F-6: 店舗を1つ特定できても、告知に「応募時に店舗を選ぶ」構造（店舗選択欄）の記載があり、店舗ごとの受付の記載が無ければ、店舗別のカードにせず店舗選択式の1件として登録する
    // （1つの抽選を店舗ごとの別カードで二重に登録しない）。「1店舗のみ応募」などの制限だけでは店舗選択式としない。特定できた店舗は選べる店舗の1つとして残す
    const j = judgeForm({ storeMode: input.storeMode ?? "fixed", requirementTags: input.requirementTags, texts: [q.title, q.context, q.card, q.post?.text, input.conditionsText].filter((x): x is string => typeof x === "string"), sourceUrls: input.sourceUrls });
    if (j.form === "store_select" && j.selectSignals.some((s) => s.code === "select_field")) {
      const ph = data.stores.find((s) => s.chainId === input.chain.id && s.name === SELECT_STORE_PLACEHOLDER);
      const known = { name: input.store.name, prefecture: input.store.prefecture ?? "" };
      input.storeMode = "select_on_apply";
      input.selectableStores = [...(input.selectableStores ?? []), ...(known.name ? [known] : [])];
      input.store = { id: ph?.id ?? null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" };
      draft.summary.store = ph ? "exact" : "none";
      secondary.push(`応募時に店舗を選ぶ構造の記載があるため、店舗選択式の1件として登録します（${known.name || "特定できた店舗"}は選べる店舗の1つ）`);
      // Stage 9H-3B: 店舗を1つ特定できていたのを、構造の記載で店舗選択式に変えた理由の記録（判断履歴のフラグが有効なときだけ）
      if (unifiedMode().judgment) pushTrace({ stage: "fixed", field: "form", value: "store_select", by: "fixed", note: `特定できた店舗（${known.name || "不明"}）を、告知の店舗選択欄の記載により選べる店舗の1つとして扱い、店舗選択式の1件にした` });
    }
  }
  // ---- Stage 9H-3G（フラグ有効時のみ）: 店舗選択式の判断を、確認済み／推定／不明に分けて記録する。
  // 今回の告知に根拠が無いときだけ、過去の確認済みの実績・系列の傾向を判断材料にする（優先順位は form-inference.ts）。推定だけを根拠に、店舗別の独立抽選を削除・統合しない
  if (formOn && input.storeMode !== "select_on_apply") {
    const lpText = platformOf(q.url) === "livepocket" ? formTexts.join("\n") : "";
    const lp = lpText ? analyzeLivePocket({ text: lpText }) : null;
    const jd = judgeForm({ storeMode: input.storeMode ?? "fixed", requirementTags: input.requirementTags, texts: formTexts, sourceUrls: input.sourceUrls, knowledge: chainKnow, perStorePages: hasSiblingStorePages(input, data.lotteries), selectableStoreCount: result.extraction.selectableStoreNames?.length ?? 0 });
    const tendency = tendencyFor({ human: deps.humanKnowledge, chain: input.chain.name, knowledge: chainKnow, platform: platformOf(q.url) });
    const storeKnown = !!input.store.name.trim() && input.store.name !== SELECT_STORE_PLACEHOLDER;
    // 9H-3M: 応募構造（内部情報）と、トレマネで店舗選択が必要か（別の判断）を重ねる。確認済みの判断は変えない
    const inf = inferWithStructure({ judgement: jd, aiUnit: result.extraction.applyUnit, livepocket: lp, storeKnown, platform: platformOf(q.url), tendency, texts: formTexts, receiveMethod: input.receiveMethod, chainKnown: !!input.chain.name.trim(), perStorePages: hasSiblingStorePages(input, data.lotteries) });
    formJudgment = { structure: inf.structure.structure, storeSelectNeed: inf.structure.storeSelectNeed, structureSignals: inf.structure.signals.filter((s) => s.weight > 0).map((s) => s.code).slice(0, 6), ...(inf.verification.needed ? { verify: { noticeEvidence: inf.verification.noticeEvidence, suggested: inf.verification.suggested.slice(0, 3) } } : {}), state: inf.state, form: inf.form, rank: inf.rank, confidence: inf.confidence, action: inf.action, priorUsed: inf.priorUsed, priorOverridden: inf.priorOverridden, refs: inf.refs ?? [], basis: inf.basis.slice(0, 3), ...(lp ? { livepocket: { klass: lp.klass, confidence: lp.confidence, missing: lp.missing.slice(0, 4) } } : {}) };
    if (inf.state !== "unknown" || inf.priorOverridden) pushTrace({ stage: "form", field: "form", value: `${inf.form}:${inf.state}`, by: "fixed", note: [inferenceLabel(inf), ...inf.basis, ...(inf.refs?.length ? [`参照した実績: ${inf.refs.join(", ")}`] : [])].join(" / ").slice(0, 500) });
    if (lp && lp.klass !== "C") pushTrace({ stage: "form", field: "form", value: `livepocket:${lp.klass}`, by: "fixed", note: lp.reasons.join(" / ").slice(0, 300) });
    if (inf.state === "estimated") {
      formEstimate = inf;
      if (inf.action === "apply") {
        const ph = data.stores.find((s) => s.chainId === input.chain.id && s.name === SELECT_STORE_PLACEHOLDER);
        input.storeMode = "select_on_apply";
        input.store = { id: ph?.id ?? null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" };
        draft.summary.store = ph ? "exact" : "none";
        secondary.push(`【推定】応募時に店舗を選ぶ抽選と推定して登録します（${inf.basis[0] ?? "系列の過去の実績"}）`.slice(0, 160));
        pushTrace({ stage: "fixed", field: "store", value: "select_on_apply", by: "fixed", note: "【推定】今回の告知に根拠が無く、系列の過去の実績から店舗選択式と推定した（確認が必要）" });
      }
      draft.warnings.push(`店舗選択式は推定です（${inf.action === "apply" ? "登録の形に反映" : "店舗が特定できているため登録の形は変えず、確認候補"}・信頼度${inf.confidence === "medium" ? "中" : "低"}）。${inf.basis[0] ?? ""}`.slice(0, 200));
    }
  }
  else if (formOn && input.storeMode === "select_on_apply") formJudgment = { state: "confirmed", form: "store_select", rank: 1, confidence: unitDecision.confidence, action: "none", priorUsed: false, priorOverridden: false, refs: [], basis: [unitDecision.by === "ai" ? "AIの読み取り・調査から店舗選択式" : "告知の構造の根拠から店舗選択式", ...unitDecision.notes.slice(0, 2)] };
  // 複数のTCGを案内する投稿では、ポケモンカード以外の明細を外す（ポケモンカードの明細が残るときだけ）
  const dropIdx = new Set(otherTcgItemIndexes(input.items));
  if (dropIdx.size > 0) {
    input.items = input.items.filter((_, i) => !dropIdx.has(i));
    draft.summary.items = draft.summary.items.filter((_, i) => !dropIdx.has(i));
    secondary.push("ポケモンカード以外の商品を除いた明細");
  }
  // 9H-3J（フラグ有効時のみ）: 商品の根拠（URL・最終遷移先・本文の抜粋・情報源の種類・信頼度）を記録する。根拠の原文が本文に無い・まとめサイトの一覧の表示だけのときは、確定候補にしない
  if (unifiedMode().judgment && process.env.COLLECT_PROVENANCE !== "off" && input.items.length > 0) {
    provenance = assessItemProvenance({ items: input.items.map((it) => it.product.name), evidence: draft.evidence.items ?? ((): { quote: string; verified: boolean } | null => { const e = (((integration as IntegrationResult | null)?.caseFile ?? (invCase as CaseFile | null))?.fields.items.evidence ?? []).find((x) => !!x.quote); return e?.quote ? { quote: e.quote, verified: true } : null; })(), viaList: !!q.viaList, sourceUrl: q.url, sourceKind: q.kind === "x_post" || q.kind === "x_oembed" ? "x_post" : q.kind === "web_page" ? "web_page" : "unknown" });
    if (provenance.verdict !== "ok") draft.warnings.push(...provenance.reasons.slice(0, 2).map((r) => r.slice(0, 160)));
  }
  const lh = q.hints;
  if (input.applyDeadline.precision === "unknown" && lh?.deadlineIso) {
    input.applyDeadline = { ...isoToFlex(lh.deadlineIso) };
    secondary.push("応募締切");
  } else if (input.applyDeadline.precision === "unknown" && lh?.deadlineDate) {
    input.applyDeadline = { precision: "date_only", date: lh.deadlineDate, time: "" };
    secondary.push("応募締切（日付のみ）");
  }
  if (input.receiveMethod === "unknown" && lh?.online) {
    input.receiveMethod = "shipping";
    secondary.push("受取方法（通販）");
  }
  // オンライン販売で店舗名が無い場合は、既存の運用に合わせて店舗名「オンライン」を使う（既存の店舗があればそれに紐付ける）
  if (!input.store.name.trim() && input.receiveMethod === "shipping" && input.chain.id) {
    const online = data.stores.find((s) => s.chainId === input.chain.id && !s.archived && isOnlineStore(s, input.chain.name));
    input.store = online ? { id: online.id, name: online.name, prefecture: "" } : { id: null, name: ONLINE_STORE_NAME, prefecture: "" };
    draft.summary.store = online ? "exact" : "none";
  } else if (!input.store.name.trim() && input.receiveMethod === "shipping") {
    input.store = { id: null, name: ONLINE_STORE_NAME, prefecture: "" };
  }
  // 店舗名「オンライン」を補ったあとで重複を判定し直す（buildDraft の時点では店舗が未確定で重複候補が空になり、同じオンライン抽選が二重登録されていた）
  draft.duplicates = findDuplicates(input, data.lotteries, q.url, data, { now: deps.now });
  // Stage 10F（開発環境のシャドー比較のみ）: 旧方式が算出した値を観測する。値を読むだけで、旧方式の処理・保存・戻り値は変えない（無効時は shadowCapture が無く何もしない）
  shadowCapture?.set({ applyUnit: result.ok ? (result.extraction.applyUnit ?? null) : null, itemCount: result.ok ? result.extraction.items.length : null, duplicates: draft.duplicates, chainId: input.chain.id });
  if (q.viaList) secondary.push("全項目（取得制限のため、まとめサイトの一覧の表示から読み取り）");
  if (secondary.length > 0) {
    const note = "二次情報（まとめサイトの一覧・公式アカウントの対応づけ）から補った項目: " + secondary.join("・") + "。公式の告知で確認してください";
    input.memo = [input.memo, note].filter(Boolean).join("\n").slice(0, 2000);
  }
  const store = data.stores.find((s) => s.id === input.store.id);
  // 代替の取得方法（一覧の表示）で必要な情報を得られた → 取得困難の記録に「代替成功」として残し、次回以降に優先する（系列・店舗×応募サービス単位）
  // 取得制限が分かっている応募先を最初から代替で読み取った場合は、失敗を数え直さず、代替の成功だけを記録する（失敗日時を更新すると、制限の解除に気づけなくなる）
  if (q.viaList && q.altSkipped) await recordAltSuccess(db, deps.householdId, deps.now, { url: c.source_url ?? q.url, chainId: input.chain.id, storeId: input.store.id, source: "list_text" });
  else if (q.viaList) await recordHardSource(db, deps.householdId, deps.now, { url: c.source_url ?? q.url, chainId: input.chain.id, storeId: input.store.id, chainName: input.chain.name, storeName: input.store.name, failKind: q.viaKind ?? "robots", alt: { source: "list_text", ok: true } });
  // 収集元の除外ルール（利用者が指定した店舗・系列）に一致したら登録しない。理由は残す
  // 抽選の実施を示す文言があるか（「新商品が発売される」だけの告知を、抽選予告として追跡・統合しない）
  const wording = hasLotteryWording([q.post?.text, q.post?.quoted?.text, q.card, q.context, q.title, result.extraction.announcementMethod, result.extraction.notes, result.extraction.conditionsText, result.extraction.verificationText, ...Object.values(draft.evidence).map((e) => e?.quote)]);
  // NEW_AI_LAUNCH: 新方式が判断の主体のときは、旧方式はここまで（原文の保存・下書き＝人の確認用と補助の証拠）。
  // 以降の補足投稿の統合・除外ルール・予告の追跡・候補の統合・既存の抽選の自動更新・重複の判定・登録・保留/除外の振り分けは行わない。判断は新方式（auto-apply.ts）
  if (!legacyMayDecide(deps.decisionEngine)) {
    const storedNew = { input, flags: draft.flags, summary: draft.summary, evidence: draft.evidence, modePending: draft.modePending, warnings: draft.warnings.slice(0, 10), notices: result.notices.slice(0, 5), confirmedAt: nowIso, engine: result.engine, listInfo: listInfoFromQueued(q, nowIso), viaList: !!q.viaList, legacyOnly: true } as unknown as Json;
    // 登録済みの抽選の再確認（候補に抽選が結び付いている）は、候補の状態（登録済み・重複）を変えない。既存の確定値は自動で変えない
    if (c.lottery_id) await finish("review", { reasons: ["再確認: 内容の変更を検出しました（新方式（AI）の判断待ち・既存の抽選は変更していません）"], draft: { ...((c.draft as object | null) ?? {}), legacyRecheck: storedNew } as unknown as Json });
    else await finish("review", { status: "pending", reasons: ["新方式（AI）の判断待ち（旧方式の読み取りは参考）"], draft: storedNew }, { review_added: 1 });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  // ---- 複数情報源の項目単位の統合（Stage 6D）。保存済みの解析結果だけを使い、AIは呼ばない
  const sctx = (deps.sourceCtx ??= await loadSourceCtx(db, deps.householdId).catch(() => ({ officialAccounts: new Set<string>(), aggregatorAccounts: new Set<string>(), listHosts: new Set(["pokeso.jp", "torecabiyori.com"]) })));
  const sc = classifySource(q.url, sctx);
  const postId = q.post?.id ?? sc.postId;
  const quotedId = q.post?.quoted?.id;
  const basis = sourceBasis(q.url, { viaList: !!q.viaList });
  const mySource: FieldSource = { ...(basis ? { basis } : {}), url: q.url, kind: q.viaList ? "list_site" : sc.kind, origin: quotedId ? `x:${quotedId}` : postId ? `x:${postId}` : q.viaList ? `list:${q.url}` : `u:${urlIdentity(q.url) ?? q.url}`, at: nowIso, ...(sc.account ? { account: sc.account } : {}), ...(postId ? { postId } : {}) };
  let myFields = provenanceFor(input, mySource);
  const openAll = await loadOpen(db, deps.householdId, sctx).catch((): OpenLite[] => []);
  let relatedIds: string[] = [];
  let old: OpenLite | null = null;
  let mergeLog: Record<string, unknown> | null = null;
  if (isSupplement(input)) {
    // 補足投稿（応募条件・発表方法だけの投稿）: 引用元・共通URL・同じ公式アカウント×系列×時刻で対象が一意に特定できるときだけ補完する
    // Stage 9A: 補完先は、確認待ちの候補と、最近自動登録した抽選の元の候補の両方から探す（一意に決まらなければ補完しない）
    const registered = await loadRecentRegistered(db, deps.householdId, sctx).catch(() => []);
    const sm = matchSupplement([...openAll, ...registered], { input, postId, quotedId, replyToId: q.post?.replyToId, account: (q.post?.username ?? sc.account ?? "").toLowerCase() || undefined, postedAt: q.post?.createdAt || nowIso, urls: [q.url, ...(input.sourceUrls ?? [])] }, c.id);
    relatedIds = sm.related;
    const rt = sm.target ? registered.find((r) => r.id === sm.target!.id) : undefined;
    if (rt && input.conditionsText?.trim()) {
      // 補完先が、すでに自動登録された抽選のとき（日時が不明でも先に登録するため）は、その抽選の応募条件を補う（未登録のときだけ。手動編集された抽選には触れない）
      const done = await autoCompleteConditions(db, rt.lotteryId, input.conditionsText).catch(() => null);
      await recordMergedSource(db, rt.lotteryId, { url: q.url, collectedAt: c.fetched_at ?? nowIso, chainName: input.chain.name, mergedAt: nowIso, reason: "補足投稿（応募条件）", candidateId: c.id, snapshot: snapshotOfInput(input) }).catch(() => false);
      await finish("skipped", { status: "excluded", triage: "auto_exclude", triage_reason: "補足投稿を登録済みの抽選へ統合", reasons: [`補足投稿を、登録済みの抽選（${rt.lotteryId.slice(0, 6)}）の応募条件として${done?.updated ? "補いました" : "確認しました（すでに登録がある、または手動で編集された抽選のため変更していません）"}`], draft: { input, summary: draft.summary, fields: myFields, mergedInto: rt.id, supplement: true } }, { excluded: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    if (sm.target && !rt) {
      const tgt = sm.target;
      const m = mergeSides({ input: tgt.input, summary: tgt.summary, fields: tgt.fields, source: tgt.source }, { input, summary: draft.summary, fields: myFields, source: mySource });
      const tRow = (await db.from("collection_candidates").select("draft,triage").eq("id", tgt.id).maybeSingle()).data;
      const tDraft = (tRow?.draft as Record<string, unknown> | null) ?? {};
      const tAssess = assessCompleteness(m.input, m.summary, { today: jstDayString(deps.now), conflict: conflictLabels(m.fields).length > 0 ? `情報源間で食い違う項目: ${conflictLabels(m.fields).join("・")}` : null, candidates: (tDraft.candidates as never) ?? undefined, modePending: !!tDraft.modePending });
      const logEntry = { at: nowIso, from: q.url, kind: "supplement", signal: sm.signal, filled: m.filled, updated: m.updated, conflicts: m.conflicts };
      await db.from("collection_candidates").update({ draft: deepClean({ ...tDraft, input: m.input, summary: m.summary, fields: m.fields, assessment: tAssess, mergeLog: [...((tDraft.mergeLog as unknown[]) ?? []), logEntry].slice(-20) }) as never, ...(tRow?.triage === "auto_retry" ? { next_run_at: nowIso } : {}) }).eq("id", tgt.id);
      await finish("skipped", { status: "excluded", triage: "auto_exclude", triage_reason: "補足投稿を統合", reasons: [`補足投稿を、同じ抽選の候補（${tgt.id.slice(0, 6)}）へ統合しました（${{ quote: "引用元・返信元", url: "共通の応募URL", account: "同じ公式アカウント・系列・時刻" }[sm.signal ?? "quote"]}で特定。補った項目: ${m.filled.map((k) => FIELD_LABEL[k]).join("・") || "なし"}）`], draft: { input, summary: draft.summary, fields: myFields, mergedInto: tgt.id, supplement: true }}, { excluded: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
  } else if (wording || (input.applyDeadline.precision !== "unknown" && !!input.applyDeadline.date)) {
    const om = matchOpen(openAll, input, c.id);
    relatedIds = om.related;
    if (om.match) {
      old = om.match;
      const m = mergeSides({ input, summary: draft.summary, fields: myFields, source: mySource }, { input: old.input, summary: old.summary, fields: old.fields, source: old.source });
      Object.assign(input, m.input);
      draft.summary = m.summary;
      myFields = m.fields;
      mergeLog = { at: nowIso, from: old.source.url, fromId: old.id, kind: "same_lottery", filled: m.filled, updated: m.updated, conflicts: m.conflicts };
    }
  }
  // 「信頼性なし」で除外した系列（系列マスターのID・系列名・別名・表記ゆれ。情報源のアカウントが不明でも適用）。登録前に必ず判定する（Stage 7Q）
  const exChain = matchExcludedChain((deps.excludedChains ??= await loadExcludedChains(db, deps.householdId).catch(() => [])), { chainId: input.chain.id, chainName: input.chain.name || result.extraction.chainName, texts: [q.title, q.post?.text, q.card], textMode: "unresolved" });
  if (exChain) {
    await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", triage: "auto_exclude", triage_reason: "信頼性なしの系列に一致", reasons: [excludedChainReason(exChain)], draft: { input, summary: draft.summary, confirmedAt: nowIso, excludedChain: { ruleId: exChain.chain.ruleId, chainId: exChain.chain.chainId, via: exChain.via, at: nowIso } } as unknown as Json, resolved_at: nowIso, completed_at: nowIso, ...acct, ...clear }).eq("id", c.id);
    await bumpStats(db, deps.householdId, deps.now, { excluded: 1 });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  const exRule = matchExclusion(rules, { storeId: input.store.id, chainId: input.chain.id, url: q.url });
  if (exRule && (exRule.scope === "store" || exRule.scope === "chain")) {
    await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", triage: "auto_exclude", triage_reason: "収集元の除外ルールに一致", reasons: [`収集元の除外ルール（${exRule.label || exRule.scope}）に一致したため登録しませんでした`], draft: { input, summary: draft.summary, confirmedAt: nowIso } as unknown as Json, resolved_at: nowIso, completed_at: nowIso, ...acct, ...clear }).eq("id", c.id);
    await bumpStats(db, deps.householdId, deps.now, { excluded: 1 });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  const dist = store ? storeDistance(data, store) : null;
  // 地域の判定には、店舗の登録 → 告知から読み取った都道府県 → 一覧に表示された都道府県の順で使う（マスターには推測で書き込まない）
  // 地域は、店舗マスター → 住所 → 告知・一覧の都道府県 → 店舗名の地域名・市区町村名の順に、根拠つきで判定する。複数店舗の一覧・曖昧な地名は不明のまま（地域外と断定しない）（Stage 7A）
  const region = judgeRegion({ masterPrefecture: store?.prefecture, address: store?.address, storeName: input.store.id ? "" : input.store.name, statedPrefecture: input.store.prefecture || lh?.prefecture || "" });
  const knownPref = region.prefecture;
  const texts = tcgTextsOf({ title: q.title, card: q.card, context: q.context, postText: q.post?.text, quotedText: q.post?.quoted?.text, products: productNamesOf(input) });
  // 利用者が確定した除外ルール（Stage 7H）も、地域・商品・通販の例外と同じ判定（evaluateCandidate）の中で評価する
  const areaSets = userRules.some((r) => r.kind === "area_chain") ? chainAreaSets(data, cond.prefectures) : undefined;
  const ev = evaluateCandidate(input, cond, { texts, prefecture: knownPref, storeKind: store?.salesKind ?? "physical", distanceKm: dist ? dist.km : null, now: deps.now, userRules, chainsInArea: areaSets?.chainsInArea, chainsWithStores: areaSets?.chainsWithStores, ...(region.basis === "conflict" ? { regionConflict: region.note.slice(0, 160) } : {}) });
  const { ready, missing, provisional } = isReady(draft, input);
  const stage = classifyStage(input, jstDayString(deps.now));
  // ---- 抽選予告の追跡（Stage 6C）
  // 抽選の実施を示す文言があるか（「新商品が発売される」だけの告知を、抽選予告として追跡しない）
  // 9H-3N: 予告か正式発表かは、日付の欠落だけでなく、募集内容が実際に公表されているかを総合判断する（announcement.ts）。
  // 応募先・日程・条件が公表されていれば、受付開始前・締切不明でも予告にしない。予告は内部管理にとどめ、通常の抽選候補・件数・通知に出さない
  const annKnown = (f: { precision: string; date?: string | null }) => f.precision !== "unknown" && !!f.date;
  const ann = judgeAnnouncement({
    texts: [...texts, input.conditionsText ?? ""],
    hasProduct: input.items.some((it) => !!it.product.name.trim()),
    applyStartKnown: annKnown(input.applyStart),
    applyDeadlineKnown: annKnown(input.applyDeadline),
    resultDateKnown: !!(input as { resultDate?: { precision: string; date?: string | null } }).resultDate && annKnown((input as unknown as { resultDate: { precision: string; date?: string | null } }).resultDate),
    hasApplyUrl: !!result.extraction.applyUrl || /応募URL:\s*\S+/.test(input.memo ?? ""),
    hasConditions: !!(input.conditionsText ?? "").trim() || (input.requirementTags ?? []).length > 0,
    chainKnown: !!input.chain.name.trim(),
  });
  const isNotice = (stage === "teaser" || stage === "partial") && ann.state === "teaser";
  // 告知が抽選の中止を明示しているときは、登録も追跡もしない。ただし他店・他商品の記載を拾った誤判定を避けるため、自動で除外せず利用者の確認にする
  if (ann.state === "cancelled" && !old?.tracking?.promotedAt) {
    await db.from("collection_candidates").update({ status: "pending", job_state: "review", triage: "manual", triage_reason: "告知に抽選の中止の記載があります", manual_reason: "告知に抽選の中止の記載があります。内容を確認してください", manual_since: nowIso, manual_state: "open", reasons: ["告知が抽選の中止を示しているため、登録せず確認待ちにしました"], draft: { input, summary: draft.summary, confirmedAt: nowIso, announcement: { state: "cancelled", reasons: ann.reasons, at: nowIso } } as unknown as Json, ...acct, ...clear }).eq("id", c.id);
    return { usedAi: true, registered: false, aiFailed: false };
  }
  // 複数の画像・本文の内容が矛盾するときは、無理に確定せず利用者の判断にする
  const conflictText = [...draft.warnings, ...Object.values(draft.flags)].find((w) => typeof w === "string" && /矛盾|食い違/.test(w) && !isUnmanagedConflict(w));
  const fieldConflicts = conflictLabels(myFields);
  const conflict = fieldConflicts.length > 0 ? `情報源間で食い違う項目があります: ${fieldConflicts.join("・")}` : conflictText ? `情報に矛盾の疑いがあります: ${String(conflictText).slice(0, 80)}` : (formEstimate as FormInference | null)?.action === "apply" ? "店舗選択式は系列の過去の実績からの推定です（確認が必要）" : (provenance as ProvenanceAssessment | null)?.verdict && (provenance as ProvenanceAssessment).verdict !== "ok" ? `商品の根拠を確認できていません（${(provenance as ProvenanceAssessment).reasons[0]?.slice(0, 80) ?? ""}）` : null;
  // 続報の照合: 追跡中の予告のうち、系列・商品・店舗が同じものを一意に探す（決められないときは統合せず、関連候補として保持）。
  // 別の情報源が同じ抽選を告知した場合（片方にだけ受付開始日がある等、読み取れた項目が違っても）、同じ抽選として追跡を引き継ぐ
  // 具体的な系列がある受付前・詳細未発表の抽選（または追跡中の予告の続報で、まだ登録できないもの）だけを追跡する
  const wantTrack = cond.trackUpcoming && !!input.chain.name.trim() && wording && (ev.verdict === "upcoming" || isNotice || (stage === "upcoming" && !ready) || (!!old?.tracking && !ready));
  const startDate = input.applyStart.precision !== "unknown" && input.applyStart.date ? input.applyStart.date : null;
  const trackingEntries = old ? diffTracking(old.input, input, nowIso, q.url) : [];
  const trackingBase: Tracking | null = wantTrack || old?.tracking ? { ...inheritTracking(old?.tracking ?? null, nowIso, q.url, startDate, trackingEntries), ...(relatedIds.length > 0 ? { related: relatedIds } : {}) } : null;
  // 予告の経過（有効・昇格・中止・延期・終了）と、予告段階の情報の引き継ぎ・判断の根拠を記録する。正式発表なら昇格として履歴に残す
  const trackingObj: Tracking | null = trackingBase
    ? ((): Tracking => {
        const prevState = { since: trackingBase.since, lastNewsAt: trackingBase.lastNewsAt, outcome: trackingBase.outcome ?? ("active" as const) };
        const outcome = nextOutcome({ prev: prevState, judgement: ann, now: deps.now, expectedStart: startDate });
        return {
          ...trackingBase,
          announcement: ann.state,
          outcome,
          carried: { chain: input.chain.name || trackingBase.carried?.chain, store: input.store.name || trackingBase.carried?.store, products: input.items.map((it) => it.product.name).filter(Boolean).length > 0 ? input.items.map((it) => it.product.name).filter(Boolean) : trackingBase.carried?.products, sourceUrls: trackingBase.sources.map((s) => s.url).slice(-5), excerpt: (texts.join(" ").slice(0, 160)) },
          lastJudgement: { state: ann.state, confidence: ann.confidence, at: nowIso, reasons: ann.reasons.slice(0, 2), toVerify: ann.toVerify.slice(0, 3) },
          ...(outcome === "promoted" && !trackingBase.promotedAt ? { promotedAt: nowIso } : {}),
        };
      })()
    : null;
  // 系列に手動で登録した条件（Stage 5R）との違い。手動条件は書き換えず、確認用に残す
  const regKinds = (data.chainConditions ?? []).filter((cc) => cc.chainId === input.chain.id).map((cc) => cc.kind);
  const cDiff = input.chain.id ? conditionDiff((input.requirementTags ?? []) as RequirementTag[], regKinds) : null;
  if (cDiff && regKinds.length > 0) draft.flags.conditions = [draft.flags.conditions, conditionDiffText(cDiff)].filter(Boolean).join(" / ");
  // 続報で元の予告の候補が不要になったときの整理（元の候補は削除せず、結果を記録して残す）
  const supersede = async (outcome: "registered" | "duplicate" | "tracking" | "excluded", lotteryId?: string) => {
    if (!old) return;
    const done = outcome === "registered" || outcome === "duplicate";
    const patch = done
      ? { status: "duplicate", job_state: "completed", lottery_id: lotteryId ?? null, triage: "auto_exclude", triage_reason: "続報により同じ抽選として整理", reasons: [outcome === "registered" ? `続報（${q.url}）で正式な抽選として登録されました` : "続報が登録済みの抽選と同じ内容でした"], manual_state: null, resolved_at: nowIso, completed_at: nowIso }
      : { status: "excluded", job_state: "skipped", triage: "auto_exclude", triage_reason: "続報の候補へ統合", reasons: [outcome === "tracking" ? `続報の候補（${q.url}）へ統合しました。同じ抽選として追跡を続けます` : "続報で収集条件の対象外と判断されました"], manual_state: null, resolved_at: nowIso, completed_at: nowIso };
    await db.from("collection_candidates").update(deepClean(patch) as never).eq("id", old.id);
  };
  const assess = assessCompleteness(input, draft.summary, { today: jstDayString(deps.now), conflict, candidates: draft.candidates, modePending: draft.modePending, verdict: ev.verdict, verdictReasons: ev.reasons });
  // Stage 9H-3E: 同じ抽選の別の候補（統合に参加した確認待ちの候補）は、この統合した候補へまとめる。利用者に同じ抽選が複数のカードで出ないように、別の候補は「統合済み」として除外する（削除しない。理由つきで残る。統合に参加しなかった別の抽選の候補は触らない）
  const integ = integration as IntegrationResult | null;
  const merged = integ ? integ.members.filter((m) => !["0-anchor", "1-investigation"].includes(m.id)).map((m) => m.id) : [];
  if (merged.length > 0) {
    await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", triage: "auto_exclude", triage_reason: `同じ抽選の別の候補（${c.id.slice(0, 6)}）へ統合`, reasons: [`同じ抽選として、候補（${c.id.slice(0, 6)}）へ統合しました。内容は統合先の候補の判断履歴で確認できます`], manual_state: null, resolved_at: nowIso, completed_at: nowIso }).in("id", merged).eq("household_id", deps.householdId).eq("status", "pending").then(() => undefined, () => undefined);
  }
  // Stage 9H-3B: 判断履歴（AIの読み取り → 固定ロジックの変更 → 最終の登録候補）。フラグが無効なら作らず、保存内容は従来と同一
  const judgment = aiCase
    ? buildJudgment({
        at: nowIso,
        aiInput: q.aiInput ?? null,
        ai: aiCase,
        final: caseFromInput(input, c.id, nowIso, "fixed", result.extraction.applyUrl || undefined),
        trace: traceSteps,
        validations: draft.warnings,
        duplicates: draft.duplicates.map((d) => `${d.level}: ${d.reason}`),
        humanHints: q.aiInput?.context ?? [],
        extraDecisions: invDecisions,
        explained,
        unreflected: invUnreflected,
        investigationCase: invCase,
        integration: integ ? { ...summarizeIntegration(integ), superseded: merged } : null,
        // reasons = 調査が必要と判断された理由（調査前）／ remaining = 登録候補が固まったあとにも残っている理由
        investigation: invState && { ...invState, remaining: investigationNeeds(caseFromInput(input, c.id, nowIso), { fetchRestricted: !!q.viaList, duplicateDoubt: draft.duplicates.length > 0 && !draft.duplicates.some((d) => d.level === "high") }).reasons },
      })
    : null;
  const stored = { ...(judgment ? { judgment } : {}), ...(formJudgment ? { formJudgment } : {}), ...(provenance ? { provenance } : {}), disposition: decideDisposition({ dups: draft.duplicates, recognized: wording }), understanding: buildUnderstanding(input, { unit: unitDecision, trace: traceSteps, evidence: Object.fromEntries(Object.entries(draft.evidence).map(([k, v]) => [k, (v?.quote ?? "").slice(0, 120)])) }), input, flags: draft.flags, summary: draft.summary, evidence: draft.evidence, modePending: draft.modePending, warnings: draft.warnings.slice(0, 10), notices: result.notices.slice(0, 5), verdict: ev.verdict, ready, provisional, secondary, confirmedAt: nowIso, engine: result.engine, listInfo: listInfoFromQueued(q, nowIso), viaList: !!q.viaList, stage, xpost: xpostSnapshot(q, draft.evidence, nowIso), ...(trackingObj ? { tracking: trackingObj } : {}), ...(cDiff ? { conditionDiff: cDiff } : {}), fields: myFields, assessment: assess, ...(relatedIds.length > 0 ? { related: relatedIds } : {}), ...(mergeLog ? { mergeLog: [mergeLog] } : {}) } as unknown as Json;
  const due = input.applyDeadline.precision === "unknown" ? undefined : { due_at: new Date(input.applyDeadline.precision === "date_time" ? `${input.applyDeadline.date}T${input.applyDeadline.time || "00:00"}:00+09:00` : `${input.applyDeadline.date}T23:59:00+09:00`).toISOString() };

  // ---- 内容の変更を検出した再解析: 既存の抽選と比べ、更新の提案か新しい抽選回かを判断する（確定情報は自動では書き換えない）
  const lot = c.lottery_id ? data.lotteries.find((l) => l.id === c.lottery_id) : undefined;
  if (q.changed && lot) {
    if (isNewRound(input, lot)) {
      // 前回の締切より後に新しい応募期間が始まった → 別の抽選として扱う。元の抽選は変更しない
      const deadlineDate = input.applyDeadline.date || "";
      const key = `${c.dedupe_key.split("#")[0]}#${deadlineDate}`.slice(0, 500);
      await db.from("collection_candidates").upsert(
        { household_id: deps.householdId, source_id: c.source_id, dedupe_key: key, source_url: c.source_url, title: c.title, status: "pending", job_state: "pending", reasons: ["新しい抽選回（解析待ち）"], draft: { queued: { ...q, changed: false, newRound: true, attempts: 0, reason: "new_round" as AiReason } } as unknown as Json } as never,
        { onConflict: "household_id,dedupe_key", ignoreDuplicates: true },
      );
      await finish("completed", { reasons: ["再確認: 新しい抽選回が始まったため、別の抽選として扱います"], draft: c.draft, kind: "new" }, { discovered_new: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    const changes = diffAgainstLottery(input, lot);
    if (changes.length === 0) {
      await finish("completed", { reasons: ["再確認: 変更はありません"], draft: c.draft, kind: "new" });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    // Stage 9B: 十分な根拠のある変更（公式または同じ情報源の更新・不明な日時を埋める・期限の延長など）は、人の承認を待たずに反映する。更新前後・情報源は履歴に残り、元に戻せる。
    // 期限の短縮・受取方法の変更などは、従来どおり更新の提案（人の確認）。失敗したときも提案に回す
    const au = await tryAutoUpdate(db, lot, input, changes, { sourceUrl: q.url, sourceKind: mySource.kind, official: mySource.kind === "official_site" || mySource.kind === "official_x", now: deps.now }).catch(() => null);
    const toPropose = au ? au.plan.propose : changes;
    if (au && au.applied.length > 0) {
      await bumpStats(db, deps.householdId, deps.now, { updated_existing: 1 });
      if (toPropose.length === 0) {
        await finish("completed", { reasons: ["自動更新: " + au.applied.map((x) => `${x.label}: ${x.before} → ${x.after}`).join("・")], draft: c.draft, kind: "new" });
        return { usedAi: true, registered: false, aiFailed: false };
      }
    } else if (au && toPropose.length === 0) {
      await finish("completed", { reasons: ["再確認: 現在の値を保持しました（新しい情報に値が無い、または元に戻された内容と同じ）"], draft: c.draft, kind: "new" });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    const base = (await db.from("lotteries").select("updated_at").eq("id", lot.id).maybeSingle()).data?.updated_at ?? null;
    await finish("review", {
      status: "pending",
      kind: "update",
      reasons: toPropose.map((x) => `${x.label}: ${x.before} → ${x.after}${au?.plan.reasons[x.key] ? `（${au.plan.reasons[x.key]}）` : ""}`),
      draft: { ...(c.draft as object), update: { changes: toPropose, baseUpdatedAt: base, input } } as unknown as Json,
    }, { review_added: 1 });
    return { usedAi: true, registered: false, aiFailed: false };
  }

  const dups = q.newRound ? draft.duplicates.filter((d) => !d.reason.includes("情報源URL")) : draft.duplicates;
  const high = dups.find((d) => d.level === "high");
  // Stage 9C（⑨）: 同一企画の複数商品（同じ期間・同じ条件・同じ店舗で、商品だけが違う告知）は、新規カードを作らず既存の1枚に商品を追加する。
  // 根拠（同じ情報源・複数商品の記載・系列の傾向）と、期間・条件の一致が揃うときだけ。応募の記録がある抽選・手動編集された抽選には足さない
  if (!high && wording) {
    const mp = planMultiProduct(input, data.lotteries, { knowledge: chainKnow, texts: formTexts, applyUnit: result.extraction.applyUnit });
    const addedRes = mp ? await addProductsToLottery(db, mp.lotteryId, mp.addItems, { actor: deps.actor ?? null, now: deps.now, sourceUrl: q.url }).catch(() => null) : null;
    if (mp && addedRes && addedRes.added > 0) {
      const added = await appendSourceUrl(db, mp.lotteryId, q.url);
      await recordMergedSource(db, mp.lotteryId, { url: q.url, collectedAt: c.fetched_at ?? nowIso, chainName: input.chain.name, mergedAt: nowIso, reason: mp.reason, candidateId: c.id, snapshot: snapshotOfInput(input) }).catch(() => false);
      pushTrace({ stage: "final", field: "product", value: `既存の抽選に${addedRes.added}商品を追加`, by: "fixed", note: mp.evidence.join("・") });
      await supersede("duplicate", mp.lotteryId);
      await finish("completed", { status: "duplicate", lottery_id: mp.lotteryId, reasons: [mp.reason, added ? "既存の抽選に情報源URLを追加しました" : "既存の抽選と同じ情報源です"], draft: stored, ...due }, { duplicates: 1, updated_existing: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
  }
  if (high) {
    const added = await appendSourceUrl(db, high.lotteryId, q.url);
    await recordMergedSource(db, high.lotteryId, { url: q.url, collectedAt: c.fetched_at ?? nowIso, chainName: input.chain.name, mergedAt: nowIso, reason: high.reason, candidateId: c.id, snapshot: snapshotOfInput(input) }).catch(() => false);
    // 注意付きで登録した抽選は、新しい情報で不足を補い、相違を再評価する（値のある項目・手動編集した抽選は上書きしない）（Stage 7A）
    const completed = await autoCompleteLottery(db, high.lotteryId, input, { official: mySource.kind === "official_site" || mySource.kind === "official_x", now: deps.now }).catch(() => null);
    await supersede("duplicate", high.lotteryId);
    await finish("completed", { status: "duplicate", lottery_id: high.lotteryId, reasons: [high.reason, added ? "既存の抽選に情報源URLを追加しました" : "既存の抽選と同じ情報です", ...(completed?.updated ? [`注意付きの抽選を自動補完しました: ${completed.filled.join("・") || "注意の再評価"}`] : [])], draft: stored, ...due }, { duplicates: 1, ...(completed?.updated ? { updated_existing: 1 } : {}) });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  if (ev.verdict === "exclude") {
    await supersede("excluded");
    // 対象外の地域による自動除外は、情報元・日時・判定した地域・理由・根拠を残す（候補は削除せず、除外一覧から確認・戻せる）
    const byRegion = isRegionReason(ev.reasons) && !!region.prefecture;
    const storedEx = byRegion ? ({ ...(stored as object), exclusion: regionExclusionOf(region, { at: nowIso, source: q.url, reason: ev.reasons.join("・") }) } as unknown as Json) : stored;
    await finish("skipped", { status: "excluded", reasons: byRegion ? [...ev.reasons, `判定根拠: ${region.note}`] : ev.reasons, draft: storedEx, ...due }, { excluded: 1, ...(byRegion ? { excluded_region: 1 } : {}) });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  // 予告・一部判明の告知に、抽選の文言が無い（新商品の発売予定などの告知）ときは、抽選予告として扱わない
  if (isNotice && !wording) {
    await finish("skipped", { status: "excluded", reasons: ["抽選の予告ではなく、発売予定などの告知と判断しました（抽選・応募に関する文言がありません）"], draft: stored, ...due }, { excluded: 1 });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  // 受付前の予告は除外しない。詳細が確定していれば通常の登録対象、未発表なら再調査として保持する
  const stageGap = !ready && (stage === "teaser" || stage === "partial") ? [`${STAGE_LABEL[stage]}: 応募の日時が未発表または不明です`] : [];
  const reasons = [...(conflict ? [conflict] : []), ...stageGap, ...ev.reasons, ...missing, ...dups.map((d) => d.reason)];
  // 登録の判定（Stage 7A）: A=十分 → 通常登録 / B=情報不足・軽微な矛盾 → 注意付きで登録 / C=抽選として成立するか判断できない → 確認待ち
  const chainRow = data.chains.find((x) => x.id === input.chain.id);
  const decision = decideRegistration({ input, verdict: ev.verdict, verdictReasons: ev.reasons, missing, fields: myFields, duplicateCount: dups.length, stage, modePending: draft.modePending, textConflict: typeof conflictText === "string" ? conflictText : null, chainStoreSelectDefault: !!chainRow?.storeSelectDefault, storeResolved: !missing.some((m) => /店舗を確実に特定できません/.test(m)), now: nowIso, wording, sourceAgeDays: ageDaysOf(q.post?.createdAt, deps.now), speculative: isSpeculative([q.post?.text, q.post?.quoted?.text, q.card, q.context, q.title, result.extraction.notes]) });
  // Stage 9A: 受付前（upcoming）・日時が未発表の告知も、抽選と認識できれば登録する（日時は未確認として保持し、続報で補う）
  const canRegisterNow = (ev.verdict === "match" || ev.verdict === "review" || ev.verdict === "upcoming") && decision.grade !== "C";
  // 追跡する予告（受付前・詳細未発表）: 要手動確認へ送らず、続報を待って保持する。受付開始が近いほど短い間隔で再確認する
  if (wantTrack && !canRegisterNow) {
    const dueAtT = due ? new Date(due.due_at) : null;
    const hdT = decideHold({ now: deps.now, dueAt: dueAtT, gaps: reasons.length ? reasons : ["内容を確認してください"], holdCount: c.hold_count ?? 0, failKind: null, altTried: !!q.viaList, important: !!q.memoId, tracking: trackingObj ? { startDate: trackingObj.startDate, lastNewsAt: trackingObj.lastNewsAt } : null });
    if (hdT.triage === "auto_exclude") {
      await supersede("excluded");
      await finish("skipped", { status: "excluded", reasons: [hdT.reason], draft: stored, ...triagePatch(hdT, c, deps.now), ...due }, { excluded: 1 });
    } else {
      await supersede("tracking");
      const head = ev.verdict === "upcoming" ? `受付前の抽選として追跡しています（受付開始: ${startDate ?? "未発表"}）` : `${STAGE_LABEL[stage]}として追跡しています`;
      await finish("review", { status: "pending", reasons: [head, ...reasons.filter((r) => !r.startsWith(STAGE_LABEL[stage]))].slice(0, 10), draft: { ...(stored as object), queued: { ...q, changed: false } } as unknown as Json, ...triagePatch(hdT, c, deps.now), ...due }, { review_added: 1 });
    }
    return { usedAi: true, registered: false, aiFailed: false };
  }
  if (canRegisterNow) {
    if (autoRegister && (deps.canRegister || deps.serviceRegister)) {
      // 店舗を特定できないときの補正（系列の「店舗選択式を基本とする」設定、または仮の店舗名）。推測で店舗を決めない
      if (decision.patch?.storeMode === "select_on_apply") {
        const ph = data.stores.find((s) => s.chainId === input.chain.id && s.name === SELECT_STORE_PLACEHOLDER);
        input.storeMode = "select_on_apply";
        input.store = { id: ph?.id ?? null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" };
      } else if (decision.patch?.store) input.store = decision.patch.store;
      if (decision.patch) pushTrace({ stage: "fixed", field: "store", value: decision.patch.storeMode === "select_on_apply" ? "select_on_apply(系列の設定)" : decision.patch.store ? `未設定(${decision.patch.store.name || "店舗未確認"})` : "変更なし", by: "fixed", note: "登録の判定が補正（系列の設定・店舗未確認）" });
      pushTrace({ stage: "final", field: "store", value: input.storeMode === "select_on_apply" ? "select_on_apply" : input.store.name || "(なし)", by: "fixed" });
      const saved = await saveLottery(db, deps.householdId, null, input, deps.actor, { asService: !deps.canRegister, autoCollected: true });
      if (saved.ok) {
        // 自動収集の印。NEW表示は新規に把握した時点を基準にする。注意付きの登録は、注意情報（項目別・理由別）と信頼度を保存する
        const dedupeKey = autoDedupeKey(input);
        const marked = await db.from("lotteries").update({ source_kind: "auto", is_new: true, registration_path: "auto", cautions: decision.cautions as unknown as Json, confidence: decision.confidence, cautions_updated_at: nowIso, ...(dedupeKey ? { auto_dedupe_key: dedupeKey } : {}) }).eq("id", saved.value.id);
        if (marked.error?.code === "23505" && dedupeKey) {
          // 並行して実行された別の処理が、同じ抽選を先に登録していた（DBの同一性キーの制約）。今回の登録はアーカイブして、既存の抽選に統合する
          const existing = (await db.from("lotteries").select("id").eq("household_id", deps.householdId).eq("auto_dedupe_key", dedupeKey).is("archived_at", null).maybeSingle()).data;
          await db.from("lotteries").update({ archived_at: nowIso }).eq("id", saved.value.id);
          if (existing) {
            const added = await appendSourceUrl(db, existing.id, q.url);
            await recordMergedSource(db, existing.id, { url: q.url, collectedAt: c.fetched_at ?? nowIso, chainName: input.chain.name, mergedAt: nowIso, reason: "並行して登録された同じ抽選（同一性キー）", candidateId: c.id, fromLotteryId: saved.value.id, snapshot: snapshotOfInput(input) }).catch(() => false);
            await supersede("duplicate", existing.id);
            await finish("completed", { status: "duplicate", lottery_id: existing.id, reasons: ["並行して登録された同じ抽選があるため、新規カードは作らず統合しました", added ? "既存の抽選に情報源URLを追加しました" : "既存の抽選と同じ情報です"], draft: stored, ...due }, { duplicates: 1 });
            return { usedAi: true, registered: false, aiFailed: false };
          }
        }
        // 登録直後に、同じ系列の最新の登録状況で共通の重複判定をやり直す（並行して登録された、締切日だけ違う同じ抽選を、先に作られた方に統合する）（Stage 7Q）
        const rec = await reconcileAutoRegistered(db, deps.householdId, saved.value.id, input, data, { now: deps.now, candidateId: c.id, sourceUrl: q.url, newRound: !!q.newRound }).catch(() => null);
        if (rec) {
          const added = await appendSourceUrl(db, rec.survivorId, q.url);
          await supersede("duplicate", rec.survivorId);
          await finish("completed", { status: "duplicate", lottery_id: rec.survivorId, reasons: [rec.reason, added ? "既存の抽選に情報源URLを追加しました" : "既存の抽選と同じ情報です"], draft: stored, ...due }, { duplicates: 1 });
          return { usedAi: true, registered: false, aiFailed: false };
        }
        // 店舗の都道府県が空のままにならないよう、確実な根拠のある都道府県だけを補う（既に入っている値は変えない）
        await fillStorePrefecture(db, saved.value.id, input.receiveMethod === "shipping" ? "" : knownPref);
        // 既存の抽選グループとの関係を調べる（Stage 8F。開発環境のみ。本番では即座に戻る。失敗しても収集は止めない）
        await afterCollectedRegistration(db, deps.householdId, saved.value.id, { asService: !deps.canRegister, actor: deps.actor });
        const storedReg = trackingObj ? ({ ...(stored as object), tracking: { ...trackingObj, promotedAt: nowIso, promotedLotteryId: saved.value.id } } as unknown as Json) : stored;
        await supersede("registered", saved.value.id);
        const withCaution = decision.grade === "B";
        const storedCaution = withCaution ? ({ ...(storedReg as object), cautions: decision.cautions, confidence: decision.confidence } as unknown as Json) : storedReg;
        await finish("completed", { status: "auto_registered", triage: "auto_register", triage_reason: withCaution ? "注意付きで自動登録（不足・相違は注意として記録）" : "条件に一致し、情報が十分なため自動登録", lottery_id: saved.value.id, reasons: [...(withCaution ? [`注意付きで自動登録しました: ${decision.cautions.map((x) => x.message.replace(/（.*$/, "")).join("／")}`] : []), provisional.length > 0 ? `条件に一致したため自動登録しました（未登録の${provisional.join("・")}は仮登録。マスター管理で確認できます）` : "条件に一致し、情報が十分なため自動登録しました", ...(secondary.length > 0 ? [`${secondary.join("・")}は二次情報（まとめサイト）です`] : [])], draft: storedCaution, ...due }, { registered_new: 1, registered_caution: withCaution ? 1 : 0, provisional_registered: provisional.length > 0 ? 1 : 0 });
        return { usedAi: true, registered: true, aiFailed: false };
      }
      // 登録の失敗はシステム側で解決できない → 要手動確認
      await finish("review", { status: "pending", reasons: [`自動登録できませんでした: ${saved.error}`], draft: stored, ...triagePatch({ triage: "manual", reason: `自動登録に失敗しました: ${saved.error}`.slice(0, 200), nextMs: null, urgency: "unknown" }, c, deps.now), ...due }, { review_added: 1 });
      return { usedAi: true, registered: false, aiFailed: false };
    }
    await finish("review", { status: "pending", reasons: ["登録可能です（自動登録がオフのため、候補として保留しています）"], draft: stored, ...due }, { review_added: 1 });
    return { usedAi: true, registered: false, aiFailed: false };
  }
  // ---- 登録できなかった候補: 自動再調査（保留）／要手動確認／自動除外に振り分ける（不明な項目を理由に、すぐ確認待ちへ送らない）
  const gaps = reasons.length ? reasons : ["内容を確認してください"];
  const dueAt = due ? new Date(due.due_at) : c.due_at ? new Date(c.due_at) : null;
  // 情報充実度 D・E は、要手動確認へ送らず、低優先度の自動追跡・再調査にとどめる（利用者の判断が要るもの・締切が近いものを除く）
  const hd = lowInfoOverride(decideHold({ now: deps.now, dueAt, gaps, holdCount: c.hold_count ?? 0, failKind: q.viaKind ?? null, altTried: !!q.viaList, important: !!q.memoId }), assess.rank, dueAt, deps.now);
  if (old && hd.triage !== "auto_exclude") await supersede("tracking");
  if (hd.triage === "auto_exclude") {
    await finish("skipped", { status: "excluded", fail_kind: "expired", reasons: [hd.reason, ...gaps.slice(0, 3)], draft: stored, ...triagePatch(hd, c, deps.now), ...due }, { excluded: 1 });
  } else {
    // 確認待ちになった理由を分類して、日別に集計する（主な確認待ち理由）
    const reasonCounts = Object.fromEntries(classifyReviewReasons([...gaps, hd.reason, ...decision.blockers]).map((k) => [k, 1]));
    await finish("review", { status: "pending", reasons: [...gaps, hd.reason].slice(0, 10), draft: { ...(stored as object), queued: { ...q, changed: false } } as unknown as Json, ...triagePatch(hd, c, deps.now), ...due }, { review_added: 1, reasons: reasonCounts });
  }
  return { usedAi: true, registered: false, aiFailed: false };
}

/** 収集元ごとの取得結果の記録。記録の失敗で本処理は止めないが、原因はログに残す */
async function recordAttempts(deps: CollectDeps, runId: string, reports: SourceReport[]): Promise<AttemptStatus[]> {
  const statuses: AttemptStatus[] = reports.map((r) => {
    if (r.status === "ok" || r.status === "blocked" || r.status === "needs_setup" || r.status === "disabled" || r.status === "not_configured") return r.status;
    // X API の月額予算に達している状態は、待っても変わらないので再試行しない
    return /予算/.test(r.message) ? "budget" : "error";
  });
  if (reports.length === 0) return statuses;
  const rows = reports.map((r, i) => ({ household_id: deps.householdId, run_id: runId, source_id: r.sourceId, trigger: deps.trigger, slot_date: deps.scheduled?.slotDate ?? null, status: statuses[i], items: r.items, new_count: r.newCount, message: r.message.slice(0, 300), detail: r.funnel ?? null }));
  const { error } = await deps.db.from("collection_source_attempts").insert(rows as never);
  if (error) console.error(`[collect] 収集元ごとの取得結果を記録できませんでした code=${error.code ?? "?"}`);
  return statuses;
}

/** 収集中のAI調査1件の最大時間（超えたら調査を諦めて従来の経路へ戻る。調査エンジン自身の上限とは別の外側の安全弁） */
const INVESTIGATION_TIMEOUT_MS = 180_000;
function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((resolve) => (t = setTimeout(() => resolve(onTimeout()), ms)))]).finally(() => clearTimeout(t));
}

export async function runCollection(deps: CollectDeps): Promise<CollectOutcome> {
  const { db, householdId, now } = deps;
  const started = Date.now();
  const budgetMs = deps.budgetMs ?? 54_000;
  const timeLeft = () => budgetMs - (Date.now() - started);

  await ensureCollectionDefaults(db, householdId);
  // 異常終了した古い実行を閉じる(多重実行防止の「実行中」が残り続けないように)
  await db.from("collection_runs").update({ status: "failed", finished_at: new Date().toISOString() }).eq("household_id", householdId).eq("status", "running").lt("started_at", new Date(Date.now() - STALE_RUN_MS).toISOString());
  const ins = await db.from("collection_runs").insert({ household_id: householdId, trigger: deps.trigger, phase: "collect" }).select("id").single();
  if (ins.error || !ins.data) {
    return ins.error?.code === "23505" ? { ok: false, code: "already_running", message: "別の収集が実行中です。終わってからもう一度実行してください" } : { ok: false, code: "error", message: "収集を開始できませんでした" };
  }
  const runId = ins.data.id;

  const reports: SourceReport[] = [];
  const notices: string[] = [];
  let aiCalls = 0;
  let xCalls = 0;
  let xBilled = 0;
  let newCount = 0;
  let registered = 0;
  let errors = 0;
  let webFetched = 0;
  let screened = 0;
  let changed = 0;
  try {
    const [setRes, srcRes] = await Promise.all([
      db.from("collection_settings").select("*").eq("household_id", householdId).limit(1).maybeSingle(),
      db.from("collection_sources").select("*").eq("household_id", householdId).order("created_at"),
    ]);
    const settings = setRes.data;
    if (!settings) throw new Error("settings");
    const cond = conditionsFromRow(settings as unknown as Record<string, unknown>);
    let sources = ((srcRes.data ?? []) as unknown as SourceRow[]).filter((s) => s.enabled && (!deps.onlySourceIds || deps.onlySourceIds.includes(s.id)));
    // 定期収集は、スロットで未取得の収集元だけ（手動収集の last_attempt_at には左右されない）
    if (deps.scheduled) sources = sources.filter((s) => deps.scheduled!.sourceIds.includes(s.id));
    const data = await loadAppDataLite(db, householdId);
    // AI読み取りは、1回の上限・月額予算（予約つき）・1時間の速度制限を守る。日次の件数上限はない
    const allow = await aiAllowance(deps, settings.max_ai_per_run);
    if (allow.note) notices.push(allow.note);
    const aiLeft = allow.allowed;

    const touch = async (s: SourceRow, patch: Record<string, unknown>) => {
      await db.from("collection_sources").update({ ...patch, last_attempt_at: now.toISOString(), updated_at: now.toISOString() }).eq("id", s.id);
    };

    // ------------------------------------------------ 取得(キューへの追加)
    for (const s of sources) {
      if (timeLeft() < 8000) {
        notices.push(`時間の都合で「${s.name}」は次回に回しました`);
        continue;
      }
      if (s.kind === "web") {
        const res = await (deps.fetchList ?? ((u: string) => fetchRespectingRobots(u, { maxBytes: WEB_LIST_MAX_BYTES, timeoutMs: 15_000 })))(s.url!);
        if (!res.ok) {
          const blocked = res.code === "robots" || res.status === 403 || res.status === 429 || res.code === "blocked";
          const message = res.code === "robots" ? "サイトのrobots.txtにより取得が許可されていません" : blocked ? "サイト側のアクセス制限により取得できません（制限は回避しません）" : `取得に失敗しました: ${res.message}`;
          await touch(s, { status: blocked ? "blocked" : "error", error_message: message.slice(0, 500), last_item_count: 0, last_new_count: 0, last_result: "failed", consecutive_failures: s.consecutive_failures + 1 });
          reports.push({ sourceId: s.id, name: s.name, status: blocked ? "blocked" : "error", message, items: 0, newCount: 0 });
          errors++;
          continue;
        }
        webFetched++;
        const entries = parseListing((s.adapter === "pokeso" || s.adapter === "torecabiyori" ? s.adapter : "generic") as AdapterId, res.body, res.finalUrl);
        if (entries.length === 0) {
          const message = "一覧から告知リンクを取得できませんでした。サイトの構造が変わったか、このサイト用の解析設定が必要です";
          await touch(s, { status: "needs_setup", error_message: message, last_item_count: 0, last_new_count: 0, last_result: "failed", consecutive_failures: s.consecutive_failures + 1 });
          reports.push({ sourceId: s.id, name: s.name, status: "needs_setup", message, items: 0, newCount: 0 });
          errors++;
          continue;
        }
        const changedBefore = changed;
        const rows: Record<string, unknown>[] = [];
        const seenKeys: { key: string; hash: string; e: ListingEntry; hints: ListHints }[] = [];
        for (const e of entries as ListingEntry[]) {
          const rel = judgeRelevance(`${e.title} ${e.context}`, { fromPokemonList: true });
          if (!rel.relevant || (!looksLikeLottery(`${e.title} ${e.context}`) && e.kind !== "x_post" && rel.uncertain && !/chusen|lottery|entry|campaign|news|blog|event/i.test(e.url))) continue;
          const key = (e.kind === "x_post" ? `x:${/(\d{5,25})$/.exec(e.url)![1]}` : e.url).slice(0, 500);
          seenKeys.push({ key, hash: hashNormalized(`${e.title} ${e.context}`), e, hints: parseListHints(`${e.title} ${e.context}`, now) });
        }
        // 既に保存している候補は、内容の変化を確認する（広告・カウントダウンなどの変化は無視した正規化ハッシュで比べる）
        const existing = new Map<string, { id: string; list_hash: string | null; job_state: string; status: string; lottery_id: string | null; draft: Json | null; change_count: number; due_at: string | null }>();
        for (let i = 0; i < seenKeys.length; i += 100) {
          const { data: ex } = await db.from("collection_candidates").select("id,dedupe_key,list_hash,job_state,status,lottery_id,draft,change_count,due_at").eq("household_id", householdId).in("dedupe_key", seenKeys.slice(i, i + 100).map((x) => x.key));
          for (const r of ex ?? []) existing.set(r.dedupe_key, r);
        }
        const unchangedIds: string[] = [];
        for (const { key, hash, e, hints } of seenKeys) {
          const old = existing.get(key);
          if (old) {
            if (old.list_hash === hash) unchangedIds.push(old.id);
            else if (old.list_hash === null) {
              // 過去の版で保存した候補: 最初の確認では記録するだけ(変更とはみなさない)
              await db.from("collection_candidates").update({ list_hash: hash, last_checked_at: now.toISOString() }).eq("id", old.id);
            } else {
              changed++;
              const live = old.status === "auto_registered" || old.status === "duplicate" || old.job_state === "review";
              // 一覧の表記ゆれ（お気に入り・応募するなど）では再解析しない。応募締切が変わったときだけ、AIで再解析する
              const newDue = hints.deadlineIso ?? (hints.deadlineDate ? `${hints.deadlineDate}T23:59:00+09:00` : null);
              // AIで判断済み（旧方式の下書き・新方式の一次判定/確定・取得済み・利用者の一括整理）の除外は、一覧の表記ゆれでは再解析しない。締切が変わったとき（有意な更新）だけ再解析する（2026-12）
              const od = old.draft as { input?: unknown; triage?: unknown; autoApply?: unknown; collectedOnly?: unknown; bulkReset?: unknown } | null;
              const analyzed = !!(od?.input || od?.triage || od?.autoApply || od?.collectedOnly || od?.bulkReset);
              const reopen = listReopen({ live, skipped: old.job_state === "skipped", analyzed, prescreened: !!preScreenFromList(hints, cond, now), oldDue: old.due_at, newDue });
              const patch: Record<string, unknown> = { list_hash: hash, content_hash: sha(`${e.title}|${e.context}`), last_checked_at: now.toISOString(), last_changed_at: now.toISOString(), change_count: old.change_count + 1, due_at: hints.deadlineIso ?? (hints.deadlineDate ? `${hints.deadlineDate}T23:59:00+09:00` : null) };
              if (reopen && old.job_state !== "pending" && old.job_state !== "processing") {
                const payload = { queued: { kind: e.kind === "x_post" ? "x_oembed" : "web_page", url: e.url, title: e.title, context: e.context, ...(e.card ? { card: e.card } : {}), ...(e.fields ? { fields: e.fields } : {}), sourceName: s.name, attempts: 0, hints, changed: true, reason: "list_change" as AiReason, listSeenAt: now.toISOString() } };
                Object.assign(patch, { job_state: "pending", status: old.job_state === "skipped" ? "pending" : old.status, kind: old.lottery_id ? "update" : "new", attempts: 0, next_run_at: null, reasons: ["内容の変更を検出しました（再解析待ち）"], draft: { ...((old.draft as object | null) ?? {}), ...payload } });
              }
              await db.from("collection_candidates").update(patch as never).eq("id", old.id);
            }
            continue;
          }
          const payload: QueuedPayload = { queued: { kind: e.kind === "x_post" ? "x_oembed" : "web_page", url: e.url, title: e.title, context: e.context, ...(e.card ? { card: e.card } : {}), ...(e.fields ? { fields: e.fields } : {}), sourceName: s.name, attempts: 0, hints, listSeenAt: now.toISOString() } };
          const dueAt = hints.deadlineIso ?? (hints.deadlineDate ? `${hints.deadlineDate}T23:59:00+09:00` : null);
          const base = { household_id: householdId, source_id: s.id, dedupe_key: key, source_url: e.url.slice(0, 500), title: safeSlice(e.title.length >= 10 ? e.title : safeSliceEnd(e.context, 80) || e.title || e.url, 200), content_hash: sha(`${e.title}|${e.context}`), list_hash: hash, due_at: dueAt, last_checked_at: now.toISOString(), discovered_run_id: runId };
          // 一覧の表示だけで除外できるもの(締切済み・対象外の地域)は、AI読み取りの前に除外する。候補としては保存し、次回以降は再判定しない
          const why = preScreenFromList(hints, cond, now);
          if (why) {
            rows.push({ ...base, status: "excluded", job_state: "skipped", reasons: [why], resolved_at: now.toISOString(), completed_at: now.toISOString(), draft: null });
            screened++;
          } else rows.push({ ...base, status: "pending", job_state: "pending", reasons: ["解析待ち"], draft: payload });
          if (rows.length >= MAX_NEW_PER_SOURCE * 3) break;
        }
        for (let i = 0; i < unchangedIds.length; i += 100) await db.from("collection_candidates").update({ last_checked_at: now.toISOString() }).in("id", unchangedIds.slice(i, i + 100));
        const saveRes = await saveCandidateRows(db, rows, deps.excludedChains ?? []);
        const added = saveRes.saved;
        if (saveRes.failed > 0) {
          errors++;
          notices.push(`「${s.name}」: 候補の保存に失敗した項目が${saveRes.failed}件あります`);
        }
        newCount += added;
        // 新規発見は「候補を初めて保存した件数」。同じ候補を何度取得しても加算されない。初回の取り込みは通常の新着と区別する
        const initial = s.last_success_at === null;
        await bumpStats(db, householdId, now, { [initial ? "discovered_initial" : "discovered_new"]: added, excluded: rows.filter((r) => r.status === "excluded").length, changed: changed - changedBefore });
        await touch(s, { status: "ok", error_message: null, last_success_at: now.toISOString(), last_item_count: entries.length, last_new_count: added, last_result: added > 0 ? "new" : changed > changedBefore ? "changed" : "no_new", consecutive_failures: 0, ...(changed > changedBefore ? { last_changed_at: now.toISOString() } : {}) });
        reports.push({ sourceId: s.id, name: s.name, status: "ok", message: `リンク${entries.length}件を確認、新しい候補${added}件${changed > changedBefore ? `・内容の変更${changed - changedBefore}件` : ""}`, items: entries.length, newCount: added });
      } else {
        // ---- X(公式API)。設定・認証・予算がそろっていなければ1回も呼ばない
        if (!settings.x_enabled) {
          await touch(s, { status: "disabled", error_message: "X収集は無効です（設定で有効にするまで、X APIは呼びません）" });
          reports.push({ sourceId: s.id, name: s.name, status: "disabled", message: "X収集は無効です（API費用が発生するため、設定で有効にするまで実行しません）", items: 0, newCount: 0 });
          continue;
        }
        if (!deps.xClient) {
          await touch(s, { status: "not_configured", error_message: "X APIのキー（X_BEARER_TOKEN）が未設定です" });
          reports.push({ sourceId: s.id, name: s.name, status: "not_configured", message: "X APIのキー（X_BEARER_TOKEN）が未設定のため、実行していません", items: 0, newCount: 0 });
          continue;
        }
        const usedRes = await db.from("collection_runs").select("x_posts").eq("household_id", householdId).gte("started_at", jstMonthStart(now));
        const monthPosts = (usedRes.data ?? []).reduce((a, r) => a + r.x_posts, 0) + xBilled;
        const remain = remainingPosts({ monthPosts, budgetJpy: settings.x_monthly_budget_jpy });
        const want = Math.min(settings.x_max_posts_per_run, remain);
        if (settings.x_monthly_budget_jpy <= 0 || want < 5) {
          const message = settings.x_monthly_budget_jpy <= 0 ? "X API月額予算が0円のため実行していません" : "X APIの今月の予算上限に達したため停止しています";
          await touch(s, { status: "error", error_message: message });
          reports.push({ sourceId: s.id, name: s.name, status: "error", message, items: 0, newCount: 0 });
          errors++;
          continue;
        }
        let userId = s.x_user_id;
        if (!userId) {
          xCalls++;
          xBilled += 2; // ユーザー取得は投稿の約2倍の単価として数える(安全側)
          const u = await deps.xClient.lookupUser(s.x_username!);
          if (!u.ok) {
            await touch(s, { status: u.code === "not_configured" ? "not_configured" : "error", error_message: u.message });
            reports.push({ sourceId: s.id, name: s.name, status: "error", message: u.message, items: 0, newCount: 0 });
            errors++;
            continue;
          }
          userId = u.id;
          await db.from("collection_sources").update({ x_user_id: u.id }).eq("id", s.id);
        }
        xCalls++;
        const r = await deps.xClient.userPosts(userId, s.x_username!, { sinceId: s.x_since_id, max: want, startTime: new Date(now.getTime() - X_FIRST_FETCH_DAYS * 86_400_000).toISOString() });
        if (!r.ok) {
          await touch(s, { status: "error", error_message: r.message });
          reports.push({ sourceId: s.id, name: s.name, status: "error", message: r.message, items: 0, newCount: 0 });
          errors++;
          if (r.code === "credits_depleted" || r.code === "unauthorized" || r.code === "rate_limited") notices.push(r.message);
          continue;
        }
        // 引用元の投稿も読み取りの対象になるため、課金の見積りに数える
        xBilled += r.posts.length + (r.posts as XPost[]).filter((p) => p.quoted).length;
        // 各段階で何件が次へ進んだかを数える（取得できた＝成功、とは扱わない）
        const funnel = emptyFunnel();
        funnel.fetched = r.posts.length;
        const rows: Record<string, unknown>[] = [];
        // 商品マスターの名称・略称・別名（「ポケカ」と書かれていない告知も、登録済みの商品名があれば関連ありとして扱う）
        const knownTerms = (deps.knownTerms ??= await (async () => {
          const [pr, al] = await Promise.all([db.from("products").select("id,official_name").eq("household_id", householdId).is("archived_at", null).limit(2000), db.from("product_aliases").select("product_id,alias").eq("household_id", householdId).limit(5000)]);
          return productTerms((pr.data ?? []).map((x) => ({ officialName: x.official_name, aliases: (al.data ?? []).filter((a) => a.product_id === x.id).map((a) => a.alias) })));
        })().catch(() => []));
        for (const p of r.posts as XPost[]) {
          if (p.images.length > 0 || (p.quoted?.images.length ?? 0) > 0) funnel.withImages++;
          if (p.quoted) funnel.withQuote++;
          if (p.links.length > 0) funnel.withLinks++;
          // 本文のキーワードだけで画像・引用つきの投稿を落とさない（Stage 6B）。他のTCG・無関係な長文・古い投稿だけ解析しない
          const j = judgeXPost({ text: p.text, images: p.images, links: p.links, createdAt: p.createdAt, quoted: p.quoted ?? null }, now, { knownTerms });
          if (!j.pass) {
            funnel.skipped[j.skip]++;
            continue;
          }
          funnel.passed[j.basis]++;
          const payload: QueuedPayload = { queued: { kind: "x_post", url: p.url, title: safeSlice(p.text, 80), context: "", sourceName: s.name, attempts: 0, listSeenAt: now.toISOString(), post: { id: p.id, text: p.text, images: p.images, links: p.links, ...(p.linkMap?.length ? { linkMap: p.linkMap } : {}), createdAt: p.createdAt, username: p.username ?? s.x_username ?? "", ...(p.authorId ? { authorId: p.authorId } : {}), ...(p.profile ? { profile: p.profile } : {}), ...(p.quoted ? { quoted: p.quoted } : {}) }, relevanceBasis: j.basis } };
          rows.push({ household_id: householdId, source_id: s.id, dedupe_key: `x:${p.id}`, source_url: p.url, x_post_id: p.id, title: safeSlice(p.text.replace(/\n/g, " "), 80) || p.url, status: "pending", job_state: "pending", reasons: ["解析待ち"], draft: payload, last_checked_at: now.toISOString(), discovered_run_id: runId });
        }
        const saveRes = await saveCandidateRows(db, rows);
        funnel.saved = saveRes.saved;
        funnel.saveFailed = saveRes.failed;
        funnel.existing = rows.length - saveRes.saved - saveRes.failed;
        const added = saveRes.saved;
        newCount += added;
        await bumpStats(db, householdId, now, { [s.last_success_at === null ? "discovered_initial" : "discovered_new"]: added });
        // 保存できなかった投稿があるときは失敗として記録する（取得した件数だけで成功にしない）
        const summaryLine = funnelLine(funnel);
        const failedSave = saveRes.failed > 0;
        if (failedSave) {
          errors++;
          notices.push(`「${s.name}」: 候補の保存に失敗した投稿が${saveRes.failed}件あります`);
        }
        await touch(s, { status: failedSave ? "error" : "ok", error_message: failedSave ? `候補の保存に失敗した投稿があります（${saveRes.failed}件）` : null, ...(failedSave ? {} : { last_success_at: now.toISOString() }), last_item_count: r.posts.length, last_new_count: added, ...(r.newestId ? { x_since_id: r.newestId } : {}) });
        reports.push({ sourceId: s.id, name: s.name, status: failedSave ? "error" : "ok", message: summaryLine, items: r.posts.length, newCount: added, funnel });
      }
    }

    // 収集元ごとの取得結果を記録する（Cron が起動したことと、実際に取得できたことを区別する）
    const attemptStatuses = await recordAttempts(deps, runId, reports);
    const itemsFound = reports.reduce((a, r) => a + r.items, 0);

    // ------------------------------------------------ 解析(キュー): 手動実行でも、定期ワーカーと同じ処理(原子的な取得・優先順位・再試行)を使う
    // 優先収集メモの照合（既存の抽選・候補・参考URL）。該当する解析待ちを先に処理できるよう、キューの処理の前に行う
    await runMemoPass(deps, { data }).catch(() => undefined);
    const q = await processQueue(deps, { settings, cond, data, aiLeft, timeLeft, perBatch: AI_CONCURRENCY });
    aiCalls += q.aiCalls;
    registered += q.registered;
    screened += q.screened;
    const leftover = q.queued;
    if (q.stopReason) notices.push(q.stopReason);
    if (screened > 0) notices.push(`一覧の表示から${screened}件を、AI読み取りの前に除外しました（締切済み・対象外の地域）`);
    if (leftover > 0) notices.push(`解析待ちが${leftover}件残っています（1回のAI読み取りの上限・時間の都合。締切が近いものから順に、バックグラウンドのワーカーが続きを解析します）`);
    if (newCount > MASS_NEW_WARN) notices.push(`新しい候補が${newCount}件と多く発生しました。収集元の変化を確認してください`);

    const pendingRes = await db.from("collection_candidates").select("id", { count: "exact", head: true }).eq("household_id", householdId).in("job_state", ["pending", "retry", "processing"]);
    await db
      .from("collection_runs")
      .update({ status: "done", finished_at: new Date().toISOString(), slot_date: deps.scheduled?.slotDate ?? null, result: runResultOf(attemptStatuses), sources_total: reports.length, sources_ok: attemptStatuses.filter((s) => s === "ok").length, sources_failed: attemptStatuses.filter((s) => !["ok", "disabled", "not_configured", "budget"].includes(s)).length, items_found: itemsFound, web_fetched: webFetched, x_posts: xBilled, x_calls: xCalls, ai_calls: aiCalls, new_count: newCount, registered_count: registered, error_count: errors, processed_count: q.processed, changed_count: changed, skipped_count: screened + q.skipped, stop_reason: q.stopReason?.slice(0, 120) ?? null, summary: reports as unknown as Json })
      .eq("id", runId);
    return { ok: true, runId, aiCalls, xCalls, xPosts: xBilled, newCount, screened, queued: leftover, registered, errors, pending: pendingRes.count ?? 0, sources: reports, notices };
  } catch {
    // 定期収集で取得結果が記録される前に失敗した収集元は、失敗として記録する（記録が無いままだと数分おきに再実行され続けるため）
    if (deps.scheduled) {
      const done = new Set(reports.map((r) => r.sourceId));
      const missing: SourceReport[] = deps.scheduled.sourceIds.filter((id) => !done.has(id)).map((id) => ({ sourceId: id, name: "", status: "error", message: "収集処理でエラーが発生しました", items: 0, newCount: 0 }));
      await recordAttempts(deps, runId, missing).catch(() => undefined);
    }
    await db.from("collection_runs").update({ status: "failed", finished_at: new Date().toISOString(), slot_date: deps.scheduled?.slotDate ?? null, result: "failed", error_count: errors + 1, summary: reports as unknown as Json }).eq("id", runId);
    return { ok: false, code: "error", message: "収集中にエラーが発生しました" };
  }
}

export interface QueueCtx {
  settings: { auto_register: boolean; consecutive_failures?: number };
  cond: CollectionConditions;
  data: AppData;
  aiLeft: number;
  timeLeft: () => number;
  perBatch: number;
}
interface QueueResult {
  aiCalls: number;
  registered: number;
  screened: number;
  skipped: number;
  processed: number;
  queued: number;
  stopReason: string | null;
}

/**
 * 解析待ち全体の事前整理(費用なし): 一覧の表示から、締切済み・対象外の地域のものを、AI読み取りの前に除外する。
 * 過去に溜まった解析待ちも対象。除外した候補は削除せず、理由を付けて残す(「確認待ちに戻す」で解析できる)。
 */
export async function triageQueue(deps: CollectDeps, cond: CollectionConditions): Promise<number> {
  const { db, householdId, now } = deps;
  const { data } = await db.from("collection_candidates").select("id,draft,kind").eq("household_id", householdId).eq("job_state", "pending").limit(2000);
  let n = 0;
  const jobs: PromiseLike<unknown>[] = [];
  for (const c of data ?? []) {
    const q = (c.draft as unknown as Partial<QueuedPayload> | null)?.queued;
    if (!q || q.kind === "x_post" || q.changed) continue;
    const why = preScreenFromList(q.hints ?? parseListHints(`${q.title} ${q.context}`, now), cond, now);
    if (!why) continue;
    n++;
    jobs.push(db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", reasons: [why], draft: null, resolved_at: now.toISOString(), completed_at: now.toISOString() }).eq("id", c.id).eq("job_state", "pending").then(() => undefined));
  }
  for (let i = 0; i < jobs.length; i += 25) await Promise.all(jobs.slice(i, i + 25));
  return n;
}

/** プロセス内で共有するホスト別の取得制御（複数の投稿・実行が同じ公式サイトへ集中しても間隔・同時接続を守る） */
const sharedHostThrottle = new HostThrottle();

const AI_PAUSE_AFTER = 5;
const AI_PAUSE_MS = 6 * 3600_000;

/**
 * ジョブキューを処理する(手動実行・定期ワーカー共通)。
 *  - claim_collection_jobs で優先順位順に原子的に取得(複数のワーカーが同時に動いても同じジョブを取らない。異常終了したワーカーのジョブはリース切れで再取得)
 *  - 解析前の絞り込み(締切済み・対象外の地域)は費用なしで先に行う
 *  - 取得とAI読み取りは並行、判定と登録は1件ずつ。時間・上限が近づいたら新しい処理を始めず、残りは次回のワーカーが引き継ぐ
 *  - AI読み取りが連続で失敗したら、一定時間自動停止する
 */
export async function processQueue(deps: CollectDeps, ctx: QueueCtx): Promise<QueueResult> {
  const { db, householdId, now } = deps;
  const out: QueueResult = { aiCalls: 0, registered: 0, screened: 0, skipped: 0, processed: 0, queued: 0, stopReason: null };
  let aiLeft = ctx.aiLeft;
  let data = ctx.data;
  const workerId = `w-${Math.random().toString(36).slice(2, 10)}`;
  let fails = ctx.settings.consecutive_failures ?? 0;
  const lease = 150;
  deps.decisionEngine ??= (await loadDecisionEngine(db, householdId)).engine;
  const rules = await activeExclusions(db, householdId);
  deps.excludedChains = rules.some((r) => r.scope === "chain") ? await loadExcludedChains(db, householdId).catch(() => []) : [];
  const userRules = await activeUserRules(db, householdId);
  // 取得の負荷制御: ホスト別の間隔は実行をまたいで共有（プロセス内）、総量は今回の実行ぶん。時間切れが近づいたら新しい取得は始めない
  deps.fetchControl ??= { throttle: selectHostGate(db, sharedHostThrottle), budget: new RunFetchBudget({ ...DEFAULT_RUN_LIMITS, deadlineAt: Date.now() + ctx.timeLeft() }), shouldCancel: () => ctx.timeLeft() < 8_000 };
  deps.xLinks ??= await loadXLinks(db, householdId).catch(() => new Map<string, XLink>());
  deps.xIdentities ??= await loadXIdentities(db, householdId).catch(() => new Map<string, SavedIdentity>());
  let budgetHit = false;
  // 2026-12: 新方式が判断の主体なら、旧方式のAI読み取りを呼ばない（取得・原文の保存・新方式への投入だけ）
  const legacyAi = legacyMayDecide(deps.decisionEngine);
  const ed: CollectDeps = legacyAi ? deps : { ...deps, extractor: collectOnlyExtractor };
  // Stage 10F（開発環境のシャドー比較のみ。無効・新方式のモデル未設定なら null で、以降の shadow 呼び出しは何もしない）
  const shadow = beginShadow();
  const triaged = await triageQueue(deps, ctx.cond);
  out.screened += triaged;
  await bumpStats(db, householdId, now, { excluded: triaged });

  while (ctx.timeLeft() >= 20_000) {
    const want = Math.min(ctx.perBatch, Math.max(aiLeft, 0) + 8); // 解析前に除外されるものは費用がかからないので、少し多めに取得する
    const claimed = await db.rpc("claim_collection_jobs", { p_household: householdId, p_limit: want, p_worker: workerId, p_lease_seconds: lease, p_now: now.toISOString() });
    // RETURNING の順序は保証されないので、優先順位の高い順に並べ直す(DBの計算と同じ priorityScore)
    const jobs = ((claimed.data ?? []) as unknown as (CandidateRow & { due_at: string | null; next_run_at: string | null; last_changed_at: string | null })[])
      .map((c) => ({ c, score: priorityScore({ now, dueAt: c.due_at ? new Date(c.due_at) : null, createdAt: new Date(c.created_at), nextRunAt: c.next_run_at ? new Date(c.next_run_at) : null, changed: c.kind === "update" || (c.last_changed_at ? now.getTime() - new Date(c.last_changed_at).getTime() < 2 * 86400_000 : false), bookmark: (c.draft as { queued?: { bookmark?: boolean } } | null)?.queued?.bookmark === true }) }))
      .sort((x, y) => y.score - x.score || (x.c.due_at ?? "9").localeCompare(y.c.due_at ?? "9"))
      .map((x) => x.c as CandidateRow);
    if (jobs.length === 0) break;

    const toAnalyze: { c: CandidateRow; q: QueuedPayload["queued"] }[] = [];
    const release: string[] = [];
    for (const c of jobs) {
      const q = (c.draft as unknown as Partial<QueuedPayload> | null)?.queued;
      if (!q) {
        await db.from("collection_candidates").update({ status: "failed", job_state: "failed", last_error: "ジョブの内容がありません", lease_until: null, locked_by: null, completed_at: now.toISOString() }).eq("id", c.id);
        continue;
      }
      // 収集元の除外ルール（利用者が指定したXアカウント・個別サイト）に一致したら、AIを呼ばずに除外する
      const exRule = matchExclusion(rules, { url: q.kind === "x_post" ? null : q.url, xUsername: q.kind === "x_post" ? q.sourceName : null });
      if (exRule) {
        await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", triage: "auto_exclude", triage_reason: "収集元の除外ルールに一致", reasons: [`収集元の除外ルール（${exRule.label || exRule.scope}）に一致したため除外しました`], resolved_at: now.toISOString(), completed_at: now.toISOString(), lease_until: null, locked_by: null }).eq("id", c.id);
        out.screened++;
        await bumpStats(db, householdId, now, { excluded: 1 });
        continue;
      }
      // 「信頼性なし」で除外した系列: 公式アカウントの対応づけが除外系列なら、AIを呼ばずに除外する。Webページ・一覧は題名の系列名でも判定する（X投稿の本文は解析後の系列で判定）
      const acctChain = q.kind === "x_post" ? ((): string | null => { const u = (q.post?.username ?? usernameFromPostUrl(q.url) ?? "").toLowerCase().replace(/^@/, ""); return u ? (deps.xLinks?.get(u)?.chainId ?? deps.xIdentities?.get(u)?.chainId ?? null) : null; })() : null;
      const exCh = matchExcludedChain(deps.excludedChains ?? [], { chainId: acctChain, texts: [q.kind === "x_post" ? null : q.title], textMode: "always" });
      if (exCh) {
        await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", triage: "auto_exclude", triage_reason: "信頼性なしの系列に一致", reasons: [excludedChainReason(exCh)], resolved_at: now.toISOString(), completed_at: now.toISOString(), lease_until: null, locked_by: null }).eq("id", c.id);
        out.screened++;
        await bumpStats(db, householdId, now, { excluded: 1 });
        continue;
      }
      const hints = q.hints ?? parseListHints(`${q.title} ${q.context}`, now);
      const why = q.kind === "x_post" || q.changed ? null : preScreenFromList(hints, ctx.cond, now);
      if (why) {
        await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", reasons: [why], draft: null, resolved_at: now.toISOString(), completed_at: now.toISOString(), lease_until: null, locked_by: null }).eq("id", c.id);
        out.screened++;
        await bumpStats(db, householdId, now, { excluded: 1 });
        continue;
      }
      if (aiLeft <= 0) {
        release.push(c.id);
        continue;
      }
      aiLeft--;
      toAnalyze.push({ c, q: { ...q, hints } });
    }
    // 上限に達して今回は解析しないジョブは、試行回数を戻して待機に戻す(次のワーカーが優先順位順に取得する)
    for (const id of release) await db.from("collection_candidates").update({ job_state: "pending", lease_until: null, locked_by: null, attempts: 0 }).eq("id", id);
    if (toAnalyze.length === 0) {
      if (aiLeft <= 0) break;
      continue;
    }

    // 実行時間の上限(60秒)を超えて実行が打ち切られないよう、バッチごとに残り時間で打ち切る
    const limit = Math.max(5_000, ctx.timeLeft() - 6_000);
    // 実行の時間枠での打ち切りは、AI側の失敗ではない（timed_out）。以前は ai_failed として連続失敗に数え、6時間の一時停止を11/26〜27に4回起こしていた（収集の解析が計24時間止まった）。
    // AI側の障害（API の失敗・SDK の時間切れ・利用上限）は従来どおり ai_failed / rate_limited として数える
    const timedOut = (): ExtractResult => ({ ok: false, kind: "url", code: "timed_out", message: "時間切れのため解析できませんでした" });
    // 月額予算の予約: 実際の呼び出しの直前に、並列実行を含めて予算内かを確認する。取れなかった候補は解析せず、待機に戻す
    const snap = await budgetSnapshot(ed);
    const denied = new Set<string>();
    const results = await Promise.all(
      toAnalyze.map(async (it): Promise<ExtractResult> => {
        const rv = await reserveBudget(ed, snap);
        if (!rv.ok) {
          denied.add(it.c.id);
          return { ok: false, kind: "url", code: "ai_failed", message: "予算" };
        }
        try {
          return await withTimeout(extractFor(ed, it.q).catch((): ExtractResult => ({ ok: false, kind: "url", code: "ai_failed", message: "解析中にエラーが発生しました" })), limit, timedOut);
        } finally {
          await rv.release();
        }
      }),
    );
    let batchAiFail = 0;
    for (let i = 0; i < toAnalyze.length; i++) {
      const it = toAnalyze[i];
      if (denied.has(it.c.id)) {
        // 予算不足で解析していない: 処理済み扱いにせず（除外もせず）、試行回数を戻して待機に残す
        budgetHit = true;
        await db.from("collection_candidates").update({ job_state: it.c.triage === "auto_retry" ? "retry" : "pending", lease_until: null, locked_by: null, attempts: Math.max(0, (it.c.attempts ?? 1) - 1) }).eq("id", it.c.id);
        continue;
      }
      const shadowCap = shadow?.newCapture();
      const r = await processCandidate(ed, data, ctx.cond, ctx.settings.auto_register, it.c, it.q, results[i], rules, userRules, shadowCap).catch(async (): Promise<Outcome> => {
        await db.from("collection_candidates").update({ status: "pending", job_state: "retry", last_error: "解析中にエラーが発生しました", next_run_at: new Date(now.getTime() + 15 * 60_000).toISOString(), lease_until: null, locked_by: null }).eq("id", it.c.id);
        return { usedAi: true, registered: false, aiFailed: true };
      });
      // 旧方式の確定・保存が終わった後に、同じ原文・同じ元データで比較用の判断を始める（待たない。旧方式の結果・保存・戻り値は変えない）
      if (shadow && shadowCap) shadow.schedule({ candidateId: it.c.id, url: it.c.source_url ?? it.q.url, title: it.q.title, evidence: evidenceFields(it.c.source_url ?? it.q.url, it.q, now.toISOString(), null).evidence ?? null, data, capture: shadowCap, now });
      // 新AIシャドーのキューへの投入（Stage 10K。既定OFF）。1回のDB呼び出しだけで、AIは呼ばない。失敗しても旧方式は変わらない
      if (deps.shadowEnqueue) {
        try {
          const evH = (it.q as { savedEvidenceHash?: string }).savedEvidenceHash ?? shadowJobHash(evidenceFields(it.c.source_url ?? it.q.url, it.q, now.toISOString(), null).evidence);
          if (evH) await Promise.race([deps.shadowEnqueue(it.c.id, evH), new Promise<void>((res) => setTimeout(res, 1500))]); // 1.5秒を超えて待たない（投入口が止まっても収集を遅らせない）
        } catch {
          /* 投入の失敗は無視する */
        }
      }
      // 新AIの登録案プレビューの自動生成（Stage 10Z。ローカル開発かつ PROPOSAL_PREVIEW=on・PROPOSAL_AUTO=on のときだけ。既定OFF。失敗・遅延しても収集は変わらない）
      await proposalAfterCandidate({ db, householdId, candidateId: it.c.id });
      out.processed++;
      if (r.usedAi) out.aiCalls++;
      if (r.aiFailed) batchAiFail++;
      if (r.registered) {
        out.registered++;
        // 登録した抽選を、以降の重複検出に反映する(同じ回の中で同じ抽選を二重に登録しない)
        data = await loadAppDataLite(db, householdId);
      }
    }
    // 連続失敗の自動停止: バッチ全体がAI側の失敗なら加算、1件でも成功したらリセット
    fails = batchAiFail === toAnalyze.length ? fails + batchAiFail : 0;
    if (fails >= AI_PAUSE_AFTER) {
      const until = new Date(Date.now() + AI_PAUSE_MS).toISOString();
      await db.from("collection_settings").update({ consecutive_failures: fails, paused_until: until, paused_reason: "AI読み取りが連続で失敗したため、6時間停止します" }).eq("household_id", householdId);
      out.stopReason = "AI読み取りが連続で失敗したため、自動処理を一時停止しました";
      break;
    }
    if (budgetHit) {
      out.stopReason = "今月のAI予算に達したため停止しています";
      break;
    }
    if (aiLeft <= 0) break;
  }
  // 開発環境のシャドー比較の終了待ち（旧方式の全候補の処理・保存が終わった後。残り時間の範囲で打ち切る。旧方式の結果は変わらない）
  await shadow?.settle(ctx.timeLeft());
  if (!out.stopReason) await db.from("collection_settings").update({ consecutive_failures: fails }).eq("household_id", householdId);
  // 残り時間に余裕があれば、前の実行で取得しきれなかったリンクを再調査する（開発限定・追加費用0）
  await maybeRunLinkRechecks({ db, householdId, gate: deps.fetchControl?.throttle ?? sharedHostThrottle, timeLeft: ctx.timeLeft });
  const left = await db.from("collection_candidates").select("id", { count: "exact", head: true }).eq("household_id", householdId).in("job_state", ["pending", "retry", "processing"]);
  out.queued = left.count ?? 0;
  await bumpStats(db, householdId, now, { queue_remaining: out.queued });
  if (aiLeft <= 0 && out.queued > 0 && !out.stopReason) out.stopReason = null;
  return out;
}

/** 告知ページの本文が変わっていないか確認する(AIは使わない)。変わっていれば再解析を、中止の表現があれば更新の提案を作る */
export async function recheckPages(deps: CollectDeps, opts: { max: number; recheckHours: number; timeLeft: () => number }): Promise<{ checked: number; changed: number }> {
  const { db, householdId, now } = deps;
  const before = new Date(now.getTime() - opts.recheckHours * 3600_000).toISOString();
  // Egress削減(#258): draft(大きなJSON)は一覧では読まず、内容が変わった候補だけ個別に読む
  const cols = "id,dedupe_key,source_url,status,lottery_id,page_hash,due_at,job_state,last_checked_at";
  const dueQuery = () =>
    db
      .from("collection_candidates")
      .select(cols)
      .eq("household_id", householdId)
      .in("job_state", ["completed", "review"])
      .in("status", ["auto_registered", "pending", "duplicate"])
      .or(`last_checked_at.is.null,last_checked_at.lt.${before}`)
      .or(`due_at.is.null,due_at.gt.${now.toISOString()}`)
      .not("source_url", "is", null);
  // Stage 9A: 応募締切が未確認のまま登録した抽選（deadline_unknown）の情報源は、続報で日時が分かる可能性が高いため、先に再確認する（優先順位: 重要情報が不足している抽選）
  const unknownDl = await db.from("lotteries").select("id").eq("household_id", householdId).eq("source_kind", "auto").is("archived_at", null).contains("cautions", JSON.stringify([{ code: "deadline_unknown" }])).limit(40);
  const unknownIds = (unknownDl.data ?? []).map((r) => r.id as string);
  const prio = unknownIds.length > 0 ? ((await dueQuery().in("lottery_id", unknownIds).order("last_checked_at", { ascending: true, nullsFirst: true }).limit(opts.max)).data ?? []) : [];
  const rest = (await dueQuery().order("last_checked_at", { ascending: true, nullsFirst: true }).limit(opts.max * 3)).data ?? [];
  const seen = new Set(prio.map((r) => r.id));
  const data = [...prio, ...rest.filter((r) => !seen.has(r.id))];
  let checked = 0;
  let changed = 0;
  for (const c of data ?? []) {
    if (checked >= opts.max || opts.timeLeft() < 10_000) break;
    if (c.dedupe_key.startsWith("x:") || !c.source_url) continue;
    const pg = await (deps.fetchPage ?? ((u: string) => fetchRespectingRobots(u)))(c.source_url);
    checked++;
    if (!pg.ok) {
      await db.from("collection_candidates").update({ last_checked_at: now.toISOString() }).eq("id", c.id);
      continue;
    }
    const text = extractPageText(pg.body, pg.finalUrl).text;
    if (text.length < 30) {
      await db.from("collection_candidates").update({ last_checked_at: now.toISOString() }).eq("id", c.id);
      continue;
    }
    const hash = hashNormalized(text);
    const patch: Record<string, unknown> = { last_checked_at: now.toISOString(), page_hash: hash };
    if (c.page_hash && c.page_hash !== hash) {
      changed++;
      const prevDraft = ((await db.from("collection_candidates").select("draft").eq("id", c.id).maybeSingle()).data?.draft as object | null | undefined) ?? {};
      const cancel = c.lottery_id ? detectCancel(text) : null;
      if (cancel && c.lottery_id) {
        // 中止の表示: 状態の更新を提案する(確定情報は自動では書き換えない)
        const base = (await db.from("lotteries").select("updated_at,event_state").eq("id", c.lottery_id).maybeSingle()).data;
        if (base && base.event_state !== "cancelled") {
          Object.assign(patch, { job_state: "review", kind: "update", status: "pending", last_changed_at: now.toISOString(), reasons: [`状態: 受付中 → 中止（告知に「${cancel}」）`], draft: { ...prevDraft, update: { changes: [{ key: "eventState", label: "状態", before: "受付中", after: "中止" }], baseUpdatedAt: base.updated_at } } });
        }
      } else {
        // 取得済みの一覧の情報（カード・店舗/商品・ヒント）は引き継ぐ。本文の更新は一覧の情報を上書きしない
        const q = rebuildQueued(prevDraft, { kind: "web_page", url: c.source_url, sourceName: "再確認", reason: "page_update", changed: true });
        Object.assign(patch, { job_state: "pending", kind: c.lottery_id ? "update" : "new", status: c.status === "auto_registered" || c.status === "duplicate" ? c.status : "pending", attempts: 0, next_run_at: null, last_changed_at: now.toISOString(), reasons: ["告知ページの内容の変更を検出しました（再解析待ち）"], draft: { ...prevDraft, queued: q } });
      }
    }
    await db.from("collection_candidates").update(patch as never).eq("id", c.id);
  }
  // Stage 9B: 日時が長く確認できていない抽選に「終了候補」の注意を付ける（非表示・削除はしない）
  await markEndCandidates(db, householdId, now).catch(() => 0);
  return { checked, changed };
}

export type WorkerOutcome =
  | { ok: true; skipped: string }
  | { ok: true; runId: string; aiCalls: number; processed: number; screened: number; registered: number; queued: number; rechecked: number; changed: number; stopReason: string | null }
  | { ok: false; message: string };


/**
 * 定期ワーカー(Supabase Cronが数分おきに起動)の1回分。解析待ちがなければ何もせず、すぐ終了する。
 * 費用の上限: ワーカーの1日の上限・既存のAI利用上限(時間/日/月額予算)・連続失敗での停止。上限に達したら次のAIリクエストを開始しない。
 */
export async function runWorker(deps: CollectDeps): Promise<WorkerOutcome> {
  const { db, householdId, now } = deps;
  const started = Date.now();
  const timeLeft = () => (deps.budgetMs ?? 54_000) - (Date.now() - started);
  const { data: settings } = await db.from("collection_settings").select("*").eq("household_id", householdId).limit(1).maybeSingle();
  if (!settings) return { ok: true, skipped: "no_settings" };
  if (!settings.worker_enabled) return { ok: true, skipped: "worker_disabled" };
  if (settings.paused_until && new Date(settings.paused_until).getTime() > Date.now()) return { ok: true, skipped: "paused" };
  if (settings.paused_until) await db.from("collection_settings").update({ paused_until: null, paused_reason: null, consecutive_failures: 0 }).eq("household_id", householdId);

  // 月額予算に達している間は、実行記録を毎回は増やさない(最初の1回だけ記録する)。新方式が主体なら旧方式のAI予算は関係しない（取得と原文の保存だけ）
  deps.decisionEngine ??= (await loadDecisionEngine(db, householdId)).engine;
  const budgetStop = await db.from("collection_runs").select("stop_reason,started_at").eq("household_id", householdId).eq("phase", "worker").order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (legacyMayDecide(deps.decisionEngine) && budgetStop.data?.stop_reason?.startsWith("今月のAI予算") && budgetStop.data.started_at >= jstMonthStart(now)) {
    const snap = await budgetSnapshot(deps);
    if (snap && snap.costJpy + snap.estimateJpy > snap.budgetJpy) return { ok: true, skipped: "budget" };
  }
  const ready = await db.from("collection_candidates").select("id", { count: "exact", head: true }).eq("household_id", householdId).or(`and(job_state.in.(pending,retry),or(next_run_at.is.null,next_run_at.lte.${new Date().toISOString()})),and(job_state.eq.processing,lease_until.lt.${new Date().toISOString()})`);
  const hasWork = (ready.count ?? 0) > 0;
  const recheckDue = await db.from("collection_candidates").select("id", { count: "exact", head: true }).eq("household_id", householdId).in("job_state", ["completed", "review"]).in("status", ["auto_registered", "pending", "duplicate"]).or(`last_checked_at.is.null,last_checked_at.lt.${new Date(now.getTime() - settings.recheck_hours * 3600_000).toISOString()}`).not("source_url", "is", null).limit(1);
  if (!hasWork && (recheckDue.count ?? 0) === 0) return { ok: true, skipped: "idle" };

  await db.from("collection_runs").update({ status: "failed", finished_at: new Date().toISOString(), stop_reason: "タイムアウト" }).eq("household_id", householdId).eq("status", "running").lt("started_at", new Date(Date.now() - STALE_RUN_MS).toISOString());
  const ins = await db.from("collection_runs").insert({ household_id: householdId, trigger: "cron", phase: "worker" }).select("id").single();
  if (ins.error || !ins.data) return { ok: true, skipped: "busy" };
  const runId = ins.data.id;
  try {
    const cond = conditionsFromRow(settings as unknown as Record<string, unknown>);
    // 解析待ちが無い回（再確認だけの回）は全件読みをしない（5分ごとの無駄な読み取りを避ける。Egress削減 #258）。メモ照合は必要なときだけ自分で読む
    const data = hasWork ? await loadAppDataLite(db, householdId) : null;
    // 月額予算（予約つき）と1時間の速度制限。日次の件数上限はない
    const allow = await aiAllowance(deps, settings.worker_batch);
    let stopReason: string | null = allow.stop === "budget" ? "今月のAI予算に達したため停止しています" : allow.note || null;
    await runMemoPass(deps, data ? { data } : {}).catch(() => undefined);
    const q = data
      ? await processQueue(deps, { settings, cond, data, aiLeft: allow.allowed, timeLeft, perBatch: AI_CONCURRENCY })
      : { aiCalls: 0, registered: 0, screened: 0, skipped: 0, processed: 0, queued: 0, stopReason: null as string | null };
    stopReason = q.stopReason ?? stopReason;
    const rc = timeLeft() > 12_000 ? await recheckPages(deps, { max: 8, recheckHours: settings.recheck_hours, timeLeft }) : { checked: 0, changed: 0 };
    await db
      .from("collection_runs")
      .update({ status: "done", finished_at: new Date().toISOString(), ai_calls: q.aiCalls, registered_count: q.registered, processed_count: q.processed, changed_count: rc.changed, skipped_count: q.screened + q.skipped, stop_reason: stopReason?.slice(0, 120) ?? null, summary: [] as unknown as Json })
      .eq("id", runId);
    return { ok: true, runId, aiCalls: q.aiCalls, processed: q.processed, screened: q.screened, registered: q.registered, queued: q.queued, rechecked: rc.checked, changed: rc.changed, stopReason };
  } catch {
    await db.from("collection_runs").update({ status: "failed", finished_at: new Date().toISOString(), error_count: 1, stop_reason: "エラー" }).eq("id", runId);
    return { ok: false, message: "ワーカーの実行中にエラーが発生しました" };
  }
}


/**
 * 既存の抽選への更新提案を反映する(利用者のログインで実行)。反映するのは日時・受取方法・状態だけ。
 * 応募・当落・スルー・購入には触れない。提案を作った後に利用者が抽選を編集していた場合(更新日時が変わっている)は反映せず、手動で確認してもらう。
 */
export async function applyCandidateUpdate(db: Db, candidateId: string): Promise<{ ok: true; applied: number } | { ok: false; message: string }> {
  const { data: c } = await db.from("collection_candidates").select("id,draft,lottery_id,kind").eq("id", candidateId).maybeSingle();
  const upd = (c?.draft as unknown as { update?: { changes: FieldChange[]; baseUpdatedAt: string | null; input?: LotteryInput } } | null)?.update;
  if (!c || !c.lottery_id || !upd) return { ok: false, message: "反映できる更新がありません" };
  const { data: lot } = await db.from("lotteries").select("id,updated_at").eq("id", c.lottery_id).maybeSingle();
  if (!lot) return { ok: false, message: "抽選が見つかりません" };
  if (upd.baseUpdatedAt && lot.updated_at !== upd.baseUpdatedAt) {
    return { ok: false, message: "提案のあとに抽選が編集されているため、自動では反映しません。内容を確認して手動で修正してください" };
  }
  const patch: Record<string, unknown> = {};
  const row = upd.input ? lotteryRow(upd.input as never, null) : null;
  for (const ch of upd.changes) {
    if (ch.key === ("eventState" as never)) {
      patch.event_state = "cancelled";
      continue;
    }
    if (!row) continue;
    for (const col of UPDATE_KEYS[ch.key] ?? []) patch[col] = (row as unknown as Record<string, unknown>)[col];
  }
  if (Object.keys(patch).length === 0) return { ok: false, message: "反映できる項目がありません" };
  const { error } = await db.from("lotteries").update(patch as never).eq("id", lot.id).eq("updated_at", lot.updated_at);
  if (error) return { ok: false, message: "反映に失敗しました" };
  const after = (await db.from("lotteries").select("updated_at").eq("id", lot.id).maybeSingle()).data?.updated_at ?? null;
  const hh = (await db.from("collection_candidates").select("household_id").eq("id", candidateId).maybeSingle()).data?.household_id;
  if (hh) await bumpStats(db, hh, new Date(), { updated_existing: 1 });
  await db
    .from("collection_candidates")
    .update({ job_state: "completed", kind: "new", status: "auto_registered", reasons: ["更新の提案を反映しました"], resolved_at: new Date().toISOString(), draft: { ...(c.draft as object), update: null, lotteryUpdatedAt: after } as unknown as Json })
    .eq("id", candidateId);
  return { ok: true, applied: Object.keys(patch).length };
}

/** 確認待ちの候補を登録する(利用者のログインで実行)。要チェックにせず、応募記録は作らない。入力は画面で修正された内容を使える */
export async function registerCandidate(db: Db, householdId: string, actor: string | null, candidateId: string, override?: LotteryInput): Promise<{ ok: true; lotteryId: string } | { ok: false; message: string }> {
  const { data: c } = await db.from("collection_candidates").select("id,draft,status,source_url").eq("id", candidateId).maybeSingle();
  if (!c) return { ok: false, message: "候補が見つかりません" };
  if (c.status === "auto_registered") return { ok: false, message: "登録済みです" };
  const input = override ?? ((c.draft as unknown as { input?: LotteryInput } | null)?.input ?? null);
  if (!input) return { ok: false, message: "登録できる内容がありません（解析前の候補です）" };
  const saved = await saveLottery(db, householdId, null, { ...input, isManaged: false, applications: [] }, actor);
  if (!saved.ok) return { ok: false, message: saved.error };
  await db.from("lotteries").update({ source_kind: "auto", is_new: true, registration_path: "auto_confirmed", confirmed_at: new Date().toISOString(), confirmed_by_profile_id: actor }).eq("id", saved.value.id);
  await bumpStats(db, householdId, new Date(), { registered_new: 1 });
  await afterCollectedRegistration(db, householdId, saved.value.id, { asService: false, actor }); // Stage 8F（開発環境のみ。本番では何もしない）
  await db.from("collection_candidates").update({ status: "auto_registered", job_state: "completed", lottery_id: saved.value.id, reasons: ["確認のうえ登録しました"], manual_state: "resolved", manual_resolved_at: new Date().toISOString(), manual_resolved_by: actor, resolved_at: new Date().toISOString(), completed_at: new Date().toISOString() }).eq("id", candidateId);
  return { ok: true, lotteryId: saved.value.id };
}

export const hashText = sha;
export const normalizeEntryUrl = normalizeUrl;
export { X_COST_PER_POST_JPY };
