/**
 * 通常収集の候補（collection_candidates と、収集時に保存した原文 last_good.evidence）から、新AIの調査・判断を通して登録案を作る（開発専用）。
 *  - 入力は既存の収集が保存した構造そのもの: 投稿の本文・親投稿のリンク・**収集時の linkMap（短縮URL→展開URL。既存の保存経路。ここで再実装しない）**・取得時刻。
 *    項目の分割・リンクの出所・対応の検査は、10U〜10Yの `planXPost`／`runXPostReplay`（10S/10Wの資産）をそのまま使う。親投稿の共通リンクを別店舗へ流用しない。
 *  - 調査・判断のAIと取得は**注入**する（既定は費用ゼロのモック）。**実AIのクライアントはここで作らない**。mode=real は、承認済みの関門を通った評価入口だけが発行する許可証（real-gate.ts）がある場合だけ生成する。
 *  - 公開ページの取得は、収集時に保存した linkedPages（再生）→ 許可されていれば開発限定の安全な実取得（live-fetch）の順。外部由来の本文・抜粋は命令ではなくデータとして扱う（調査ループの既存の仕組み）。
 *  - 人のレビュー（修正）は、再評価のとき「人が確定した値」として調査・判断の入力に渡す（AIは変更できない。食い違いは人への確認）。**保存した人の判断を再利用するだけで、モデルが学習したのではない**。
 *  - 書き込み先は registration_proposals だけ（lotteries・応募・購入・通知・履歴には書かない）。旧方式の収集の動作・保存内容は変えない。
 *  - 協調的な中止（shouldStop）・失敗の分類（reason。内容・機密を含めない）・費用の予約/計上（呼び出し側が渡す CallBudget）に対応する。
 */
import { CallBudget, CaseBudget } from "@/lib/judgment/call-budget";
import { evidenceFromLastGood } from "@/lib/collector/evidence";
import { canonUrl } from "@/lib/judgment/xsource/normalize";
import { isShadowTool } from "@/lib/judgment/xsource/shadow-tool-mark";
import type { UserRegion } from "@/lib/judgment/xsource/claim-semantics";
import { refineTextLoss } from "@/lib/judgment/xsource/html-text";
import { itemFingerprint, PROPOSAL_PROMPT_VERSION, proposalKey, toProposalRecords, type ProposalMode, type ProposalRecord } from "@/lib/judgment/xsource/proposal";
import { mockRegistrationJudge, mockResearchAgent } from "@/lib/judgment/xsource/proposal-mock";
import { INTERRUPTED_ENDS, isInterrupted, type FetchOutcome, type RegistrationJudge, type ResearchAgent, type ResearchLimits, type ResearchTools } from "@/lib/judgment/xsource/research-loop";import { runXPostReplay, type StoredXPost } from "@/lib/judgment/xsource/x-origin";
import type { Db } from "@/lib/server/lottery-service";
import { proposalPreviewEnabled } from "./flag";
import { isRealRunTicket, type RealRunTicket } from "./real-gate";
import { coverageStatsOf, documentFromEvidence, loadBestDocument, saveCoverageStats, saveDocuments, type StoredDocument } from "./evidence-store";
import { saveProposals, type SaveSummary } from "./store";
import { judgeIdentity, opportunityFromRecord, type ExistingOpportunity, type IdentityJudge } from "@/lib/judgment/xsource/opportunity-identity";
import { attachIdentity, identityField, loadExistingOpportunities } from "./identity-store";
import { advise, discoverFeatures, type ReadHint } from "@/lib/judgment/xsource/experience";
import { analyzeImages, type ImageAnalysisResult, type VisionClient } from "@/lib/judgment/xsource/image-evidence";
import { experiencesFromResult, loadExperiences, loadImageObservation, loadIntakeObservations, saveExperience, saveImageObservation } from "./experience-store";

export interface GenerateDeps {
  agent: ResearchAgent;
  judge: RegistrationJudge;
  mode: ProposalMode;
  modelId: string | null;
  /** 開発限定の実ページ取得（許可されているときだけ渡す）。無ければ、保存済みの linkedPages だけ */
  liveFetch?: (url: string) => Promise<FetchOutcome>;
  now?: () => Date;
  /** 実AI（mode=real）の許可証。承認済みの関門を通った評価入口だけが発行する。無ければ real は生成しない */
  ticket?: RealRunTicket;
  /** 読み取り専用の検索ツール（実AIの評価入口だけが渡す。無ければ検索しない） */
  search?: ResearchTools["search"];
  /** 調査の上限。mock/replay の既定は予約0・検索なし。real は評価入口が決める */
  limits?: Partial<ResearchLimits>;
  /** 全体の予算と、項目ごとの上限（円）。real では必須（予算なしの実AIは実行しない） */
  budget?: CallBudget;
  perItemCapJpy?: number;
  /** この候補の調査を打ち切る実時刻（エポックミリ秒）。判断の時間を残し、サーバーの実行上限を越えないため（F1） */
  researchDeadlineMs?: number;
  /** 協調的な中止（true で、以降の項目を処理しない） */
  shouldStop?: () => boolean;
  /**
   * 画像のビジョン解析（注入。既定は無し）。収集時の画像読み取りが無い画像だけを解析する（再利用・重複課金の回避）。**有料の実ビジョンは別途の明示承認が必要**で、ここでは作らない。
   * 画像から読んだ内容は仮説（原本未照合）として観察に渡し、本文と矛盾すれば矛盾として残す（事実へ昇格させない）。
   */
  vision?: VisionClient;
  /** 調査経験の反映と蓄積（既定 true）。false で、経験を読まず・書かない（比較実験の対照群） */
  learn?: boolean;
  /** 適応型判断の2段目（上位モデルの判断）。agent があれば上位が追加の調査もする（AUTONOMY_RESTORATION）。無ければ1段 */
  escalation?: { judge: RegistrationJudge; model: string; primaryModel?: string; auditRate?: number; /** 上位の判断の条件を広げる（隔離評価のみ） */ broad?: boolean; agent?: import("@/lib/judgment/xsource/research-loop").ResearchAgent };
  /** AUTONOMY_RESTORATION（再開可能な実行）: 以前の実行で完了した項目番号（この実行では調べない） */
  skipItems?: ReadonlySet<number>;
  /** 1回の実行の残り時間（LIVE_SNAPSHOT_REVIEW: 照合の開始の判断。調査用の canStartItem は項目の数を数えるので使わない） */
  timeLeftMs?: () => number;
  /** F1: 調査途中で中断した項目を、前回の続き（読んだページ・暫定の判断・残りの問い）から調べる（既定 true） */
  resumeCarry?: boolean;
  /** 同一性の判断（JUDGMENT_IDENTITY_EFFICIENCY §2）: 登録済みの抽選・他の候補の登録案と照合し、結果を登録案（fields._identity）に保存する。抽選には書かない */
  identity?: { judge: IdentityJudge; model: string };
  /** 次の項目を始めてよいか（1回の実行の残り時間）。false なら以降の項目は次の実行へ（未完了） */
  canStartItem?: () => boolean;
  /** 項目ごとの調査の締切（項目を始めるときに評価） */
  itemDeadline?: () => number | undefined;
}

/** 費用ゼロのモード（既定）。実AIではない */
export const mockDeps = (extra: Partial<GenerateDeps> = {}): GenerateDeps => ({ agent: mockResearchAgent, judge: mockRegistrationJudge, mode: "mock", modelId: null, ...extra });

export interface CandidateRow {
  id: string;
  x_post_id?: string | null;
  source_url?: string | null;
  last_good?: unknown;
  /** 候補の draft（一次判定 draft.triage を読むため。無ければ一次判定なし） */
  draft?: unknown;
}

/** 保存済みの原文（StoredEvidence）を、新AIの入力（保存済みの公開投稿）へ。収集時の linkMap をそのまま渡す */
/**
 * 収集時に保存された、本文以外の文脈（切り詰め・画像）を、AIへ渡す注記にする。観察としてのみ渡し、引用の根拠にはしない。
 * - 本文が上限で切られている: 末尾の項目・条件が欠けている（「無い」ではなく未確認）
 * - 画像: 収集時のAIが画像から読み取った情報（原本と未照合）。画像そのものはここでは提示されない＝画像の内容は一部または全部が未確認
 */
export const NOTE_TRUNCATED = "この投稿の本文は収集時の保存で上限に切り詰められており、末尾の項目・条件は確認できない";
export const NOTE_IMAGE_UNREAD = "投稿に画像があるが、収集時に画像から読み取れた内容が保存されていない（画像の内容は未確認）";
export function contextNotes(e: NonNullable<ReturnType<typeof evidenceFromLastGood>>): string[] {
  const notes: string[] = [];
  if (e.truncated) notes.push(NOTE_TRUNCATED);
  const readings = e.imageReadings ?? [];
  if (readings.length) {
    notes.push(`収集時のAIが画像から読み取った情報（原本と未照合。画像${e.imageCount ?? "?"}枚のうち一部のみの可能性）: ${readings.slice(0, 12).map((r) => `${r.field}=${r.text.slice(0, 80)}`).join(" / ")}`);
  } else if ((e.imageCount ?? 0) > 0) notes.push(NOTE_IMAGE_UNREAD);
  return notes;
}

/**
 * 利用者の対象地域（既存の収集設定: 都道府県・オンライン可否）。固定の店名・県名のルールではなく、設定から読む。読み取りに失敗・未設定なら null（推測で補わない）。
 */
export async function loadUserRegion(db: Db, householdId: string): Promise<UserRegion | null> {
  try {
    const { data } = await (db as unknown as { from: (n: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: { prefectures?: string[] | null; include_online?: boolean | null } | null }> } } } }).from("collection_settings").select("prefectures,include_online").eq("household_id", householdId).maybeSingle();
    if (!data) return null;
    return { prefectures: (data.prefectures ?? []).filter((p) => typeof p === "string" && p.length <= 8).slice(0, 47), includeOnline: !!data.include_online };
  } catch {
    return null;
  }
}

/**
 * 地域の設定を、AIへの観察として渡す注記にする。「応募機会が実在するか」と「利用者に適合するか」は別の軸:
 *  - 適合は fit_region に（適合・不適合・不明と根拠）。実在は他の項目と判断に。
 *  - 店舗の所在地が設定の地域外で、通販・発送・オンライン応募などで応募・受取できる記載が無いと根拠で確認できたときは、利用者向けの除外（exclude）にしてよい。
 *    exclude_reason に「対象地域外」と、所在地が書かれた原文の引用（証拠IDつき）を書く。このとき応募機会の実在は別に記録する（除外は実在の否定ではない）。曖昧・未確認なら、追加調査か暫定。
 */
export function regionFitNote(region: UserRegion | null): string | null {
  if (!region) return null;
  const prefs = region.prefectures;
  return `利用者の対象地域の設定（既存の収集設定）: ${prefs.length ? prefs.join("・") : "都道府県の指定なし（全国）"}／オンライン抽選: ${region.includeOnline ? "対象" : "対象外"}。応募機会の実在と利用者への適合は別の軸。適合は fit_region に適合・不適合・不明と根拠を書く。適合は「利用者が応募して受け取れるか」。応募がオンラインでも、受取が地域外の店頭だけ（発送なし）なら受け取れない（不適合）。店舗の所在地が設定の地域外で、通販・発送など地域外から受け取れる記載が無いと根拠で確認できたときは exclude とし、exclude_reason に「対象地域外」と所在地が書かれた原文の引用を書き、応募機会の実在は別に記録する。地域の表示だけで機会の実在を否定しない。曖昧・未確認なら追加で調べるか暫定`.slice(0, 800);
}

/**
 * 利用者が管理している商品（商品マスター。既存の蓄積データ）。新しい弾・セットの名前（発売直後の拡張パックなど）はAIが知らないことがあるため、
 * 「ポケモンカードの商品か」の判断の材料として渡す（データ。名前が一致しても、フィギュア・グッズ等の別商品の可能性は原文で確かめる）。固定の判定には使わない
 */
export async function loadProductMasterNote(db: Db, householdId: string): Promise<string | null> {
  try {
    const r = (await (db as unknown as Loose).from("products").select("official_name").eq("household_id", householdId).order("created_at", { ascending: false }).limit(80)) as { data: { official_name: string }[] | null };
    const names = [...new Set((r.data ?? []).map((x) => x.official_name).filter(Boolean))].slice(0, 60);
    return names.length ? `利用者が管理しているポケモンカードの商品の名前（商品マスター・データ）: ${names.join("／")}。この名前の商品はポケモンカードの商品として扱ってよい（ただし同じ名前を使ったフィギュア・サプライ等の別商品でないかは原文で確かめる）`.slice(0, 1500) : null;
  } catch {
    return null;
  }
}

export function postFromCandidate(c: CandidateRow): StoredXPost | null {
  const e = evidenceFromLastGood(c.last_good);
  if (!e) return null;
  // 取得元ページ（収集時に取得したページ）。応募先URLとは別の意味で渡す。公開の http(s) のみ。X・短縮URLは対象外（追跡しない既存方針）
  const src = e.url ?? c.source_url ?? null;
  const sourcePage = src && /^https?:\/\//i.test(src) && !/^https?:\/\/(?:[^/]*\.)?(?:x\.com|twitter\.com|t\.co)(?:[/:?#]|$)/i.test(src) ? { url: src.slice(0, 500), via: e.via, fetchedAt: e.fetchedAt } : null;
  // 原文がX投稿でない（告知ページの本文・まとめサイトの一覧カード）なら、取得元ページはこの候補の告知ページそのもの
  const announcement = !!sourcePage && e.via !== "x_api" && e.via !== "x_oembed" && !c.x_post_id;
  return { postId: (c.x_post_id ?? e.hash).slice(0, 40), text: e.text, links: e.links ?? [], ...(e.linkMap?.length ? { linkMap: e.linkMap } : {}), recordedAt: e.fetchedAt, ...(sourcePage ? { sourcePage } : {}), ...(announcement ? { sourceIsAnnouncement: true } : {}), ...(contextNotes(e).length ? { notes: contextNotes(e) } : {}) };
}

/** 保存済みの全文（整形後）から取得結果を作る。HTMLは保存しないため、本文と構造化の観察をそのまま使う */
const fromDocument = (d: StoredDocument): Extract<FetchOutcome, { ok: true }> => ({ ok: true, finalUrl: d.url, fetchedAt: d.fetchedAt, html: "", text: d.text, cleaned: true, structure: d.structure, ...(refineTextLoss(d.textLoss ?? undefined, d.text).length ? { textLoss: refineTextLoss(d.textLoss ?? undefined, d.text) } : {}), ...(d.truncated ? { notice: `保存済みの本文も切り詰められている（${d.truncatedReason ?? "上限"}）。後半は確認できない` } : {}) });

/** 投稿本文の抜粋が切れていれば、保存済みの投稿の全文に置き換える（無ければそのまま） */
export async function withFullPostText(db: Db, householdId: string, c: CandidateRow, post: StoredXPost): Promise<StoredXPost> {
  if (!post.notes?.includes(NOTE_TRUNCATED)) return post;
  const e = evidenceFromLastGood(c.last_good);
  const url = c.source_url ?? e?.url ?? null;
  if (!url) return post;
  const d = await loadBestDocument(db, householdId, c.id, url);
  if (!d || d.origin !== "collector_post" || d.truncated || d.text.length <= post.text.length) return post;
  const notes = (post.notes ?? []).filter((n) => n !== NOTE_TRUNCATED);
  const { notes: _old, ...rest } = post; // eslint-disable-line @typescript-eslint/no-unused-vars
  return notes.length ? { ...rest, text: d.text, notes } : { ...rest, text: d.text };
}

/** 保存済みの全文を使うときの注記（由来・取得時刻・字数。取得時刻の時点の内容で、現在の状態ではない） */
export function savedNotice(d: StoredDocument, withStructure: boolean): string {
  const from = d.origin.startsWith("collector") ? "収集時に取得" : d.origin === "prefetch" ? "調査の前に事前取得" : "以前の調査で取得";
  return `保存済みのページ全文（${from}・取得時刻 ${d.fetchedAt}・${d.textChars}字${withStructure ? "" : "・ページ内リンクの記録なし"}）。この取得時刻の時点のページの内容。評価の基準時刻（収集時刻）での状態は、このページの記載（受付期間・受付中の表示）と基準時刻を照らして判断する`;
}

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 失敗の分類（内容・機密を含めない）。無言で握りつぶさず、呼び出し側が記録できる */
export type FailReason = "disabled" | "no_evidence" | "run_failed" | "real_not_permitted" | "no_budget" | "save_failed";
export type GenerateResult = { ok: true; records: ProposalRecord[]; save: SaveSummary; storage: { documents: { saved: number; existing: number; failed: number }; stats: { saved: number; failed: number }; experiences?: { saved: number; hinted: number }; images?: ImageAnalysisResult["counts"] }; stopped: boolean; costJpy: number; /** この実行で完了した項目・まだ完了していない項目（未着手＋調査途中で中断＋保存失敗。再開用）・項目の総数 */ processedItems?: number[]; pendingItems?: number[]; totalItems?: number; /** 調査途中で中断した項目（F1。未着手とは別に数える） */ interruptedItems?: number[]; /** 照合が未了の項目（PILOT_READINESS。調査・判断は完了） */ identityPendingItems?: number[]; /** 前回の続きから調べた項目 */ carriedItems?: number[] } | { ok: false; reason: FailReason };

/** 保存済みの登録案の行が「調査途中で中断した」ものか（isInterrupted と同じ基準を、保存した列で判定する） */
export function storedRowInterrupted(r: { end_reason: string | null; decision: string; verified: boolean; held_reasons: string[] | null }): boolean {
  if (r.decision === "none") return true;
  if ((r.held_reasons ?? []).some((x) => x.startsWith("budget_") || x === "judge_failed")) return true;
  if (!INTERRUPTED_ENDS.has(r.end_reason ?? "")) return false;
  return !(r.verified && (r.decision === "register" || r.decision === "exclude"));
}

/** 照合の1回に要る時間の目安（呼び出しの待ち時間は残り時間に合わせて縮める） */
export const IDENTITY_MIN_MS = 45_000;

/** 同じ候補の現行の登録案で、調査・判断は完了したが照合が未了（fields._identity.identity.pending）の行 */
type RetryRow = { id: string; proposal_key: string; item_no: number; decision: string; fields: Record<string, unknown> | null; source_urls: string[] | null; pages: { url?: string }[] | null; cost_jpy: number | null };
export async function loadIdentityPendingRows(db: Db, householdId: string, candidateId: string): Promise<RetryRow[]> {
  try {
    const r = (await (db as unknown as Loose).from("registration_proposals").select("id,proposal_key,item_no,decision,verified,end_reason,held_reasons,fields,source_urls,pages,cost_jpy,prompt_version").eq("household_id", householdId).eq("candidate_id", candidateId).is("superseded_at", null).limit(60)) as { data: (RetryRow & { verified: boolean; end_reason: string | null; held_reasons: string[] | null; prompt_version: string | null })[] | null };
    return (r.data ?? []).filter((x) => x.prompt_version === PROPOSAL_PROMPT_VERSION && !storedRowInterrupted(x) && !!(x.fields as { _identity?: { identity?: { pending?: string } } } | null)?._identity?.identity?.pending);
  } catch {
    return [];
  }
}
/** 現行の版を、照合の結果だけを変えた新しい版に置き換える（registration_proposal_replace。古い版は残る）。失敗したら false */
async function replaceWithIdentity(db: Db, rowId: string, identity: unknown, addCost: number | null): Promise<boolean> {
  try {
    const cur = (await (db as unknown as Loose).from("registration_proposals").select("*").eq("id", rowId).is("superseded_at", null).maybeSingle()) as { data: Record<string, unknown> | null; error: unknown };
    if (cur.error || !cur.data) return false;
    const { id: _id, created_at: _c, superseded_at: _s, judged_at: _j, ...rest } = cur.data;
    void _id; void _c; void _s; void _j;
    const row = { ...rest, version: Number(rest.version ?? 1) + 1, fields: { ...((rest.fields as Record<string, unknown>) ?? {}), _identity: identity }, ...(addCost ? { cost_jpy: Math.round((Number(rest.cost_jpy ?? 0) + addCost) * 10_000) / 10_000 } : {}) };
    const rp = (await (db as unknown as { rpc: (n: string, a: object) => PromiseLike<{ error: unknown }> }).rpc("registration_proposal_replace", { p_old: rowId, p_row: row })) as { error: unknown };
    return !rp.error;
  } catch {
    return false;
  }
}
const recordAsExisting = (x: ProposalRecord, basisAt: string): ExistingOpportunity => ({ id: `p:${x.proposalKey}`, kind: "proposal", chain: "", store: x.fields.store?.value ?? "", storeMode: x.fields.apply_unit?.value ?? "unknown", selectableStores: [], products: x.fields.product?.value ? [x.fields.product.value] : [], applyStart: x.fields.apply_start?.value ?? null, applyDeadline: x.fields.deadline?.value ?? null, result: x.fields.result_at?.value ?? null, sourceUrls: x.sourceUrls, createdAt: basisAt, humanConfirmed: false, decision: x.decision });

/** 中断した項目の続き（前回読んだページ・前回の暫定の判断と残りの問い）。同じプロンプト版の現行の行だけ（版の違う古い調査は引き継がない） */
export async function loadCarry(db: Db, householdId: string, candidateId: string): Promise<Map<number, { urls: string[]; feedback: string }>> {
  const out = new Map<number, { urls: string[]; feedback: string }>();
  try {
    const r = (await (db as unknown as Loose).from("registration_proposals").select("item_no,end_reason,decision,verified,held_reasons,pages,unknowns,fields,prompt_version").eq("household_id", householdId).eq("candidate_id", candidateId).is("superseded_at", null).limit(60)) as { data: { item_no: number; end_reason: string | null; decision: string; verified: boolean; held_reasons: string[] | null; pages: { url?: string }[] | null; unknowns: { what: string; why: string }[] | null; fields: Record<string, { value?: string | null }> | null; prompt_version: string | null }[] | null };
    for (const x of r.data ?? []) {
      if (x.prompt_version !== PROPOSAL_PROMPT_VERSION || !storedRowInterrupted(x)) continue;
      const urls = (x.pages ?? []).map((p) => p.url).filter((u): u is string => typeof u === "string" && u.startsWith("https://")).slice(0, 8);
      const why = String(x.fields?._rationale?.value ?? "").slice(0, 300);
      const unk = (x.unknowns ?? []).map((u) => u.what).filter((w) => !w.startsWith("任意項目の根拠が未確認")).slice(0, 5);
      out.set(x.item_no, { urls, feedback: `中断の理由: ${x.end_reason ?? "不明"}${(x.held_reasons ?? []).length ? `・${(x.held_reasons ?? []).slice(0, 3).join(",")}` : ""}。前回の暫定の判断: ${x.decision}${why ? `（${why}）` : ""}${unk.length ? `。前回の残りの問い: ${unk.join(" / ")}` : ""}` });
    }
  } catch {
    /* 引き継げなくても最初から調べる（費用は予算が縛る） */
  }
  return out;
}

type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 人の修正（項目ごと）と、レビューした版の項目の識別（見出し・本文の識別子）。適用先の照合に使う */
export interface HumanCorrection {
  /** レビューした時点の項目番号（項目の識別子が無い古い版の照合と、「この番号の項目に修正があった」の判定に使う） */
  itemNo: number;
  values: Record<string, string>;
  label: string | null;
  fingerprint: string | null;
}
/**
 * 人の修正が、いまの項目と同じ項目のものか。項目番号は再収集・並び替えで別の項目を指すことがあるため、識別子（見出し＋本文由来）が両方にあれば一致を必須にする。
 * 識別子が無い古い版は見出しで照合する（見出しだけでは同じ見出し内の入れ替わりを区別できないため、従来より厳しくはならない）。どちらも照合できなければ適用しない。
 */
export function correctionMatches(c: HumanCorrection, plan: { groupLabel: string; itemText: string }): boolean {
  if (c.fingerprint) return c.fingerprint === itemFingerprint(plan);
  return c.label !== null && c.label === plan.groupLabel.slice(0, 120);
}
/** いまの項目に適用する人の修正を探す。識別子が一致する修正は、項目番号が変わっていても項目に付いて移る。識別子の無い古い版は同じ番号で見出しが一致するときだけ */
export function findCorrection(list: readonly HumanCorrection[], itemNo: number, plan: { groupLabel: string; itemText: string }): HumanCorrection | undefined {
  const fp = itemFingerprint(plan);
  return list.find((c) => c.fingerprint === fp && c.itemNo === itemNo) ?? list.find((c) => c.fingerprint === fp) ?? list.find((c) => !c.fingerprint && c.itemNo === itemNo && correctionMatches(c, plan));
}
/** この番号の項目に以前の修正があるが、どの修正もいまの項目と一致しない（項目が変わった）。人の再確認が必要 */
export function correctionUnmatched(list: readonly HumanCorrection[], itemNo: number, plan: { groupLabel: string; itemText: string }): boolean {
  return list.some((c) => c.itemNo === itemNo) && !findCorrection(list, itemNo, plan);
}

/** 候補の各項目について、最新の人のレビューの修正を「人が確定した値」として読む（AIが上書きしない）。却下・保留は値を持たない */
export async function loadHumanCorrections(db: Db, householdId: string, candidateId: string, postId: string): Promise<HumanCorrection[]> {
  const keys = new Map<string, number>();
  for (let i = 1; i <= 60; i++) keys.set(proposalKey(candidateId, postId, i), i);
  const out: HumanCorrection[] = [];
  const r = (await (db as unknown as Loose).from("registration_proposal_reviews").select("proposal_key,proposal_id,decision,edits,created_at").eq("household_id", householdId).in("proposal_key", [...keys.keys()]).order("created_at", { ascending: false })) as { data: { proposal_key: string; proposal_id: string; decision: string; edits: Record<string, string> }[] | null };
  const seen = new Set<string>();
  for (const x of r.data ?? []) {
    if (seen.has(x.proposal_key)) continue; // 最新のレビューだけ
    seen.add(x.proposal_key);
    if (x.decision !== "approve_with_edits") continue;
    const vals = Object.fromEntries(Object.entries(x.edits ?? {}).filter(([, v]) => typeof v === "string" && v.trim()));
    if (!Object.keys(vals).length) continue;
    // レビューした版の項目の見出し（店舗など）。再収集で項目の並びが変わっても、別の項目へ人の修正を移さないための照合に使う
    const row = (await (db as unknown as Loose).from("registration_proposals").select("item_label,item_fingerprint").eq("household_id", householdId).eq("id", x.proposal_id).maybeSingle()) as { data: { item_label: string; item_fingerprint: string | null } | null };
    out.push({ itemNo: keys.get(x.proposal_key)!, values: vals, label: row.data ? row.data.item_label : null, fingerprint: row.data?.item_fingerprint ?? null });
  }
  return out;
}

export async function generateProposalsForCandidate(a: { db: Db; householdId: string; candidate: CandidateRow; deps?: GenerateDeps; env?: Record<string, string | undefined>; persist?: boolean }): Promise<GenerateResult> {
  const env = a.env ?? process.env;
  const shadowTicket = isRealRunTicket(a.deps?.ticket) && a.deps?.ticket.origin === "prod_shadow"; // 本番シャドーの許可証は、多重の本番ゲートを通した呼び出し側だけが持つ
  if (!proposalPreviewEnabled(env) && !shadowTicket) return { ok: false, reason: "disabled" };
  // 本番シャドーの道具: 実取得・画像解析は、本番の許可（承認済みの入口）を通して作った印つきのものだけ。検索も同じく、本番の入口が印をつけたもの（makeSearchTool を通した部品）だけ
  if (shadowTicket && ((a.deps?.search && !isShadowTool(a.deps.search)) || (a.deps?.liveFetch && !isShadowTool(a.deps.liveFetch)) || (a.deps?.vision && !isShadowTool(a.deps.vision)))) return { ok: false, reason: "real_not_permitted" };
  const postRaw = postFromCandidate(a.candidate);
  if (!postRaw) return { ok: false, reason: "no_evidence" };
  // EVIDENCE_UTILIZATION: 候補の行の投稿本文が抜粋の上限で切れているとき、収集時に保存した投稿の全文（collector_post）を種に使う（「後半は未確認」の注記を外す）
  const post0 = await withFullPostText(a.db, a.householdId, a.candidate, postRaw);
  const deps = a.deps ?? mockDeps();
  const real = deps.mode === "real";
  if (real && !isRealRunTicket(deps.ticket)) return { ok: false, reason: "real_not_permitted" }; // 実AIは、承認済みの関門を通った評価入口の許可証がある場合だけ
  if (real && !deps.budget) return { ok: false, reason: "no_budget" }; // 予算なしの実AIは実行しない
  const stored = evidenceFromLastGood(a.candidate.last_good);
  const clock0 = deps.now ?? (() => new Date());
  // 画像: 収集時の読み取りを再利用し、読み取りの無い画像だけを（注入されたビジョンで）解析する。結果は仮説として観察に渡し、本文との矛盾を残す
  let imageAnalysis: ImageAnalysisResult | null = null;
  const cachedUrls = new Set<string>();
  if (stored?.imageRefs?.length) {
    const vision: VisionClient | undefined = deps.vision
      ? async (req) => {
          // 保存済みの解析結果（同じモードのものだけ）。期間内なら取得せず再利用／期間を過ぎていたら画像を取り直し、内容が同じなら再利用・違えば再解析
          const c = await loadImageObservation(a.db, a.householdId, a.candidate.id, req.imageUrl, deps.mode, clock0());
          if (c && !c.stale) {
            cachedUrls.add(req.imageUrl);
            const meta = { ...(c.sha256 ? { sha256: c.sha256 } : {}), reusedFromCache: true };
            return c.status === "failed" ? { failed: c.failureReason ?? "unknown", message: "前回取得できなかった画像（再試行の期間内）", retryable: false, meta } : { readings: c.readings, meta };
          }
          return deps.vision!(c && c.status !== "failed" && c.sha256 ? { ...req, known: { sha256: c.sha256, readings: c.readings } } : req);
        }
      : undefined;
    // 収集時に取得・検査した結果（解析が未実施の画像の理由を、承認待ち／取得失敗の分類として明示する）
    const intakeRows = await loadIntakeObservations(a.db, a.householdId, a.candidate.id);
    const intake: Record<string, { reason: string; meta?: { sha256?: string; width?: number; height?: number } }> = {};
    for (const [u, r] of intakeRows) intake[u] = { reason: r.status === "failed" ? (r.failureReason ?? "vision_error") : "pending_approval", meta: { ...(r.sha256 ? { sha256: r.sha256 } : {}), ...(r.width ? { width: r.width } : {}), ...(r.height ? { height: r.height } : {}) } };
    imageAnalysis = await analyzeImages({ intake, imageRefs: stored.imageRefs, existing: stored.imageReadings ?? [], postText: [stored.text, ...(stored.linkedPages ?? []).map((l) => l.text)].join("\n").slice(0, 1_000_000), ...(vision ? { vision } : {}) }).catch(() => null);
  }
  const post1 = imageAnalysis
    ? { ...post0, notes: [...(post0.notes ?? []).filter((n) => !n.startsWith("収集時のAIが画像から読み取った情報") && n !== NOTE_IMAGE_UNREAD), ...imageAnalysis.notes].slice(0, 16) }
    : post0;
  // 利用者の対象地域（既存の収集設定）: 「応募機会の実在」とは別軸の「適合」として渡す。地域が合わないことだけを除外の根拠にしない
  const userRegion = await loadUserRegion(a.db, a.householdId);
  const fitNote = regionFitNote(userRegion);
  const productNote = await loadProductMasterNote(a.db, a.householdId);
  const extraNotes = [fitNote, productNote].filter((x): x is string => !!x);
  const post = extraNotes.length ? { ...post1, notes: [...(post1.notes ?? []), ...extraNotes].slice(0, 16) } : post1;
  // 調査経験: 類似ページの検証済みの経験があれば、最初に見せる位置の提案（仮説）を作る。位置の優先だけで、全文の参照可能性は変わらない
  const experiences = deps.learn === false ? [] : await loadExperiences(a.db, a.householdId, 400, deps.mode); // 同じモードの経験だけ（モック・旧経路の経験を実AIの材料にしない）
  const hintsByUrl = new Map<string, ReadHint[]>();
  const linked = new Map((stored?.linkedPages ?? []).map((l) => [canonUrl(l.url).key, l]));
  const clock = deps.now ?? (() => new Date());
  // F1: 調査途中で中断した項目の続き。前回読んだページは、保存済みの全文から読み戻す（外部へ取り直さない・同じ版で続ける）
  const carry = deps.resumeCarry === false ? new Map<number, { urls: string[]; feedback: string }>() : await loadCarry(a.db, a.householdId, a.candidate.id);
  const carryKeys = new Set([...carry.values()].flatMap((c) => c.urls.map((u) => canonUrl(u).key)));
  const tools: ResearchTools = {
    now: clock,
    wallNow: () => new Date(), // 経過時間・取得時刻は実際の時刻（基準時刻 clock は収集時刻に固定されうる）
    ...(deps.researchDeadlineMs !== undefined ? { researchDeadlineMs: deps.researchDeadlineMs } : {}),
    ...(experiences.length > 0
      ? {
          readHints: (url: string, text: string) => {
            const adv = advise({ features: discoverFeatures({ url, text }), docChars: text.length, experiences, now: clock().toISOString() });
            hintsByUrl.set(canonUrl(url).key, adv.hints);
            return adv.hints;
          },
        }
      : {}),
    ...(deps.search ? { search: deps.search } : {}),
    fetchPage: async (u: string): Promise<FetchOutcome> => {
      // 順序（EVIDENCE_UTILIZATION）: ①保存済みの全文（収集時・事前取得・以前の調査。構造つき・基準時刻に近い版）②収集時の保存本文（上限に達していなければ全文）
      //   ③最新の取得（許可されている場合）④以前に保存した全文 ⑤切り詰められた収集時の本文（切り詰めを明示）
      if (carryKeys.has(canonUrl(u).key)) {
        const prevDoc = await loadBestDocument(a.db, a.householdId, a.candidate.id, u);
        if (prevDoc && !prevDoc.truncated) return { ...fromDocument(prevDoc), notice: savedNotice(prevDoc, prevDoc.structure?.links !== undefined) };
      }
      const hit = linked.get(canonUrl(u).key);
      // 抜粋が全文より短い（収集時に fullChars を記録）ページは切り詰め。記録が無い古い保存は、抜粋の上限に達していれば切り詰めとみなす
      const truncated = !!hit && (hit.truncated === true || (hit.fullChars !== undefined && hit.fullChars > hit.text.length) || (hit.fullChars === undefined && hit.text.length >= 3000));
      // ① 取得元ページ以外（投稿のリンク先・たどったページ）も、保存済みの全文を先に使う。以前はリンク先の短い抜粋を構造なしの擬似HTMLで返し、
      //    抜粋が切れていれば保存済みの全文があっても再取得していた（取得時点の構造・時刻を失い、外部アクセスと時間を使っていた）
      const isSource = !!post0.sourcePage && canonUrl(u).key === canonUrl(post0.sourcePage.url).key;
      if (!isSource) {
        const saved = await loadBestDocument(a.db, a.householdId, a.candidate.id, u, undefined, clock().toISOString());
        const withStructure = saved?.structure?.links !== undefined;
        // 収集時（collector*）・調査前の事前取得（prefetch）の全文だけ。以前の調査が保存した文書は、後段の規則（抜粋より長いときだけ）で使う（同じ入力の再評価で版が増えないように）
        const fromCollection = !!saved && (saved.origin.startsWith("collector") || saved.origin === "prefetch");
        if (saved && fromCollection && !saved.truncated && (withStructure || !deps.liveFetch || saved.textChars > (hit?.text.length ?? 0))) return { ...fromDocument(saved), notice: savedNotice(saved, withStructure) };
      }
      if (hit && !truncated) return { ok: true, finalUrl: hit.url, html: `<html><body>${escapeHtml(hit.text)}</body></html>`, text: hit.text, ...(hit.fetchedAt ? { fetchedAt: hit.fetchedAt } : {}) }; // 収集時に保存した公開ページ本文の再生（外部アクセスなし）
      // 取得元ページ: すでに保存した全文（取得時刻つき）があれば、それを最優先で使う。再取得より確実（ページの変化・消失・終了表示に左右されず、同じ証拠で比較・再現できる）で、外部アクセスも要らない。
      // 取得時刻は**実際に取得した時刻**で、評価の基準時刻（収集時刻）とは別。由来も区別する（収集時に取得／以前の調査で取得）。現在の状態ではない。保存が無い・切り詰められているときだけ、実取得へ進む。
      if (!hit && isSource) {
        const saved = await loadBestDocument(a.db, a.householdId, a.candidate.id, u, undefined, clock().toISOString());
        // ページ内リンク（次に調べる候補）を持たない旧い保存文書は、実取得できるなら取得し直して、リンクつきで保存し直す（実取得が無ければ保存全文を使う）
        const hasLinks = saved?.structure?.links !== undefined;
        // 収集時に取得したページ全文（origin=collector。PRODUCTION_PARITY で本番でも保存）は、候補の行の抜粋と同じ長さでも全文であることが確認できるので採用する
        if (saved && !saved.truncated && (saved.origin === "prefetch" || saved.origin.startsWith("collector") || saved.text.length > (stored?.text.length ?? 0)) && (hasLinks || !deps.liveFetch || saved.origin === "prefetch")) return { ...fromDocument(saved), notice: savedNotice(saved, hasLinks) };
      }
      if (deps.liveFetch) {
        const live = await deps.liveFetch(u).catch(() => null);
        if (live && live.ok) return live;
        if (!hit && live) {
          const doc = await loadBestDocument(a.db, a.householdId, a.candidate.id, u);
          if (doc) return fromDocument(doc);
          return live;
        }
      }
      const doc = await loadBestDocument(a.db, a.householdId, a.candidate.id, u);
      if (doc && (!hit || doc.textChars > hit.text.length)) return fromDocument(doc);
      // 取得元ページ（収集時に取得したページ）: 実取得できない（許可なし・失敗）ときは、収集時に保存した文章を、全文ではない旨の注記つきで返す（再取得ではない）
      if (!hit && stored?.text && post0.sourcePage && canonUrl(u).key === canonUrl(post0.sourcePage.url).key) {
        return { ok: true, finalUrl: post0.sourcePage.url, html: `<html><body>${escapeHtml(stored.text)}</body></html>`, text: stored.text, notice: `収集時に保存された取得元ページの文章（${stored.text.length}字。ページ全文ではない可能性がある。後半・他の部分は確認できない）` };
      }
      if (hit) {
        // 収集時の保存は先頭 MAX_LINKED_PAGE_CHARS 字で切り詰められる。後半は確認できない事実を観察に明示し、AIが「無い」と読まないようにする
        const notice = `この本文は収集時の保存で先頭${hit.text.length}字（全文${hit.fullChars ?? "不明"}字）に切り詰められており、後半は確認できない（無いのではなく未確認）`;
        return { ok: true, finalUrl: hit.url, html: `<html><body>${escapeHtml(hit.text)}</body></html>`, text: hit.text, notice };
      }
      return { ok: false, reason: "not_public" };
    },
  };
  try {
    const budget = deps.budget ?? new CallBudget({ maxCalls: 40, maxCostJpy: 0.0001 }); // mock/replay: 費用ゼロ（予約0）
    const limits = deps.limits ?? { agentReserveJpy: 0, judgeReserveJpy: 0, searchReserveJpy: 0, maxSearches: 0, maxTurns: 3, maxFetches: 3 };
    const corrections = await loadHumanCorrections(a.db, a.householdId, a.candidate.id, post.postId).catch(() => [] as HumanCorrection[]);
    // 候補単位の予算（CaseBudget）は親に計上するので、自分の使用額は caseCostJpy（PILOT_READINESS: 評価の再開で上限を合算するために導入）
    const spentOf = (): number => (budget instanceof CaseBudget ? budget.caseCostJpy : budget.costJpy);
    const before = spentOf();
    // 人の修正は、レビューした項目と今の項目の見出しが一致するときだけ適用する（項目番号だけで当てると、並びが変わったとき別の店舗へ移る）
    const protectedFor = (n: number, plan: { groupLabel: string; itemText: string }): Record<string, string> | undefined => {
      return findCorrection(corrections, n, plan)?.values;
    };
    const correctionSkipped = (n: number, plan: { groupLabel: string; itemText: string }): boolean => {
      return correctionUnmatched(corrections, n, plan);
    };
    // PILOT_READINESS §2-2: 前回、調査・判断は完了したが照合だけが未了（未照合）の項目は、調査をやり直さず照合だけをやり直す
    // 再開（同じジョブの続き＝skipItems がある）のときだけ。新しい証拠・人の修正での再評価（skipItems なし）は、従来どおり全ての項目を調べ直す
    const identityRetry = deps.identity && deps.skipItems !== undefined ? await loadIdentityPendingRows(a.db, a.householdId, a.candidate.id) : [];
    const retrySet = new Set(identityRetry.map((x) => x.item_no));
    const skipForRun = retrySet.size ? new Set([...(deps.skipItems ?? []), ...retrySet]) : deps.skipItems;
    const identityPending = new Set<number>();
    // 照合だけのやり直し（保存済みの登録案の行に照合の結果を付けた新しい版を作る。調査・判断の結果は変えない）。
    // LIVE_SNAPSHOT_REVIEW: 調査の前に行う（短い段を先に終わらせる。以前は調査の後で、調査が時間を使い切ると照合だけが毎回残りえた）
    const identityRetried: number[] = [];
    if (deps.identity && identityRetry.length && a.persist !== false) {
      const basisAt = stored?.fetchedAt ?? clock().toISOString();
      const load = await loadExistingOpportunities(a.db, a.householdId, { basisAt, candidateId: a.candidate.id, mode: deps.mode, sameCandidateExcept: retrySet });
      const postUrls = [a.candidate.source_url, a.candidate.x_post_id ? `https://x.com/i/status/${a.candidate.x_post_id}` : null].filter((u): u is string => !!u);
      for (const row of identityRetry) {
        const noTime = !!deps.timeLeftMs && deps.timeLeftMs() < IDENTITY_MIN_MS;
        const others = load.items.filter((e) => e.id !== `p:${row.proposal_key}`);
        const id = await judgeIdentity({ opportunity: opportunityFromRecord({ proposalKey: row.proposal_key, decision: row.decision, sourceUrls: row.source_urls ?? [], fields: (row.fields ?? {}) as never, pages: row.pages ?? [] }, postUrls), existing: others, existingComplete: load.ok, noTime, judge: deps.identity.judge, budget, ...(deps.mode === "real" ? {} : { reserveJpy: 0 }), basisAt, model: deps.identity.model, ...(deps.timeLeftMs && Number.isFinite(deps.timeLeftMs()) ? { timeoutMs: deps.timeLeftMs() - 5_000 } : {}) });
        // 登録案の行は追記だけ（更新は置き換えの印だけ）。照合の結果を付けた新しい版を、既存の置き換えの関数（1つのトランザクション）で作る。調査・判断の内容は同じ
        const ok = await replaceWithIdentity(a.db, row.id, identityField(id), id.costJpy);
        if (!ok || id.pending) identityPending.add(row.item_no);
        else identityRetried.push(row.item_no);
      }
    }
    const run = await runXPostReplay({
      post,
      agent: deps.agent,
      judge: deps.judge,
      tools,
      budget,
      limits,
      now: clock(),
      shouldStop: deps.shouldStop,
      registerRequiresUnit: true,
      ...(deps.escalation ? { escalation: deps.escalation } : {}),
      ...(userRegion ? { userRegion } : {}),
      protectedFor,
      ...(deps.perItemCapJpy ? { budgetFor: () => new CaseBudget(budget, deps.perItemCapJpy!) } : {}),
      ...(skipForRun ? { skipItems: skipForRun } : {}),
      ...(deps.canStartItem ? { canStartItem: deps.canStartItem } : {}),
      ...(deps.itemDeadline ? { itemDeadline: deps.itemDeadline } : {}),
      ...(carry.size ? { carryFor: (n: number) => carry.get(n) } : {}),
    });
    const records = toProposalRecords({ candidateId: a.candidate.id, post, run, mode: deps.mode, modelId: deps.modelId, fetchedAt: stored?.fetchedAt ?? null, protectedFor, correctionSkipped });
    // 同一性（§2）: 機会の抽出（上の調査・判断）とは別の段で、登録済みの抽選・他の候補・同じ候補の他の項目と照合する。照合先・根拠・差・予定の操作を登録案に保存する（抽選は変えない）
    // PILOT_READINESS §2: 相手を全て読めない・時間/予算が無い・AIの失敗は「未照合」（独立にしない）。未照合の項目は完了に数えず、次の実行で照合だけをやり直す
    if (deps.identity) {
      const basisAt = stored?.fetchedAt ?? clock().toISOString();
      const load = await loadExistingOpportunities(a.db, a.householdId, { basisAt, candidateId: a.candidate.id, mode: deps.mode, sameCandidateExcept: new Set([...records.map((x) => x.itemNo), ...retrySet]) });
      const postUrls = [a.candidate.source_url, a.candidate.x_post_id ? `https://x.com/i/status/${a.candidate.x_post_id}` : null].filter((u): u is string => !!u);
      for (const [i, r] of records.entries()) {
        const res = run.results.find((x) => x.plan.itemNo === r.itemNo)?.result;
        if (r.decision === "none" || !res || isInterrupted(res)) continue; // 未完了の項目は照合しない（続きを調べてから）
        const siblings: ExistingOpportunity[] = records.slice(0, i).filter((x) => x.decision === "register" || x.decision === "tentative").map((x) => recordAsExisting(x, basisAt));
        // 1回の実行の時間枠に照合の呼び出しが収まらないときは呼ばない（未照合。次の実行で照合だけをやり直す）。
        // LIVE_SNAPSHOT_REVIEW: 以前は調査の開始の閾値（105秒）で判断し、本番で照合の半数が未照合になっていた。照合に要る時間（約45秒）で判断する
        const noTime = !!deps.timeLeftMs && deps.timeLeftMs() < IDENTITY_MIN_MS;
        const id = await judgeIdentity({ opportunity: opportunityFromRecord(r, postUrls, res.evidence.find((e) => e.kind === "seed")?.text), existing: [...load.items, ...siblings], existingComplete: load.ok, noTime, judge: deps.identity.judge, budget, ...(deps.mode === "real" ? {} : { reserveJpy: 0 }), basisAt, model: deps.identity.model, ...(deps.timeLeftMs && Number.isFinite(deps.timeLeftMs()) ? { timeoutMs: deps.timeLeftMs() - 5_000 } : {}) }); // モック・再生は費用0（予約しない）
        attachIdentity(r, id);
        if (id.pending) identityPending.add(r.itemNo);
        if (id.costJpy) r.costJpy = Math.round(((r.costJpy ?? 0) + id.costJpy) * 10_000) / 10_000; // 照合の費用も、その登録案の費用に含める（保存した費用の合計＝実行の計上）
      }
    }
    const save = a.persist === false ? { inserted: 0, unchanged: 0, superseded: 0, failed: 0 } : await saveProposals(a.db, a.householdId, records);
    if (save.failed > 0 && save.inserted === 0 && save.unchanged === 0) return { ok: false, reason: "save_failed" };
    // 取得した全文と、取得網羅性の計測を保存する（失敗しても登録案は失わない。失敗は件数で返す）
    const storage: { documents: { saved: number; existing: number; failed: number }; stats: { saved: number; failed: number }; experiences?: { saved: number; hinted: number }; images?: ImageAnalysisResult["counts"] } = { documents: { saved: 0, existing: 0, failed: 0 }, stats: { saved: 0, failed: 0 } };
    if (a.persist !== false) {
      const docs = run.results.flatMap(({ result }) => result.evidence.map((e) => documentFromEvidence(e, { collectorTruncatedAt: e.notice ? e.text.length : undefined })).filter((d): d is StoredDocument => d !== null));
      storage.documents = await saveDocuments(a.db, a.householdId, a.candidate.id, docs);
      const stats = run.results.flatMap(({ plan, result }) => coverageStatsOf({ proposalKey: proposalKey(a.candidate.id, post.postId, plan.itemNo), result, mode: deps.mode, collectorLimit: undefined }));
      storage.stats = await saveCoverageStats(a.db, a.householdId, stats);
      if (imageAnalysis) {
        storage.images = imageAnalysis.counts;
        for (const o of imageAnalysis.observations) if (!cachedUrls.has(o.url)) await saveImageObservation(a.db, a.householdId, a.candidate.id, o, { mode: deps.mode, modelId: deps.modelId, at: clock0().toISOString() });
      }
      if (deps.learn !== false) {
        let saved = 0;
        let hinted = 0;
        for (const { plan, result } of run.results) {
          for (const e of experiencesFromResult({ result, candidateId: a.candidate.id, proposalKey: proposalKey(a.candidate.id, post.postId, plan.itemNo), mode: deps.mode, at: clock0().toISOString(), hintsByUrl })) {
            if (await saveExperience(a.db, a.householdId, e)) saved++;
            if (e.hintUsed) hinted++;
          }
        }
        storage.experiences = { saved, hinted };
      }
    }
    // F1: 完了＝AIが調査・判断を終え、保存もできた項目だけ。時間・予算・障害で中断した項目と保存に失敗した項目は、未着手の項目と同じく次の実行で続ける
    const failedKeys = new Set(save.failedKeys ?? []);
    const interruptedItems = run.results.filter((x) => isInterrupted(x.result)).map((x) => x.plan.itemNo);
    const unsaved = records.filter((r) => failedKeys.has(r.proposalKey)).map((r) => r.itemNo);
    const notDone = new Set([...interruptedItems, ...unsaved, ...identityPending]); // 未照合の項目も完了に数えない（照合だけをやり直す）
    const processedItems = [...run.results.map((x) => x.plan.itemNo), ...identityRetried].filter((n) => !notDone.has(n));
    const pendingItems = [...new Set([...run.pending, ...notDone])].sort((x, y) => x - y);
    return { ok: true, records, save, storage, stopped: run.stopped, costJpy: Math.round((spentOf() - before) * 10_000) / 10_000, processedItems, pendingItems, totalItems: run.plans.length, interruptedItems, ...(identityPending.size ? { identityPendingItems: [...identityPending].sort((x, y) => x - y) } : {}), carriedItems: run.results.filter((x) => carry.has(x.plan.itemNo)).map((x) => x.plan.itemNo) };
  } catch {
    return { ok: false, reason: "run_failed" };
  }
}

/** 確認待ち（review）の候補すべてについて、登録案を作る（手動の生成が呼ぶ。モックのみ）。1件の失敗が他に影響しない */
export async function generateForPendingCandidates(a: { db: Db; householdId: string; deps?: GenerateDeps; env?: Record<string, string | undefined>; limit?: number }): Promise<{ candidates: number; inserted: number; unchanged: number; superseded: number; skipped: number }> {
  const out = { candidates: 0, inserted: 0, unchanged: 0, superseded: 0, skipped: 0 };
  if (!proposalPreviewEnabled(a.env ?? process.env)) return out;
  const deps = a.deps ?? mockDeps();
  if (deps.mode === "real") return out; // 画面・server action からは実AIを生成しない（評価入口だけ）
  const q = (a.db as unknown as Loose).from("collection_candidates").select("id,x_post_id,source_url,last_good").eq("household_id", a.householdId).eq("job_state", "review").in("status", ["pending", "failed"]).is("lottery_id", null).order("created_at", { ascending: false }).limit(a.limit ?? 30);
  const rows = (await q) as { data: CandidateRow[] | null };
  for (const c of rows.data ?? []) {
    const r = await generateProposalsForCandidate({ db: a.db, householdId: a.householdId, candidate: c, deps, env: a.env });
    out.candidates++;
    if (!r.ok) out.skipped++;
    else {
      out.inserted += r.save.inserted;
      out.unchanged += r.save.unchanged;
      out.superseded += r.save.superseded;
    }
  }
  return out;
}
