/**
 * I3: Muse取込の振り分けと自動本登録（サービス権限・世帯はトークンから決まる）。
 * 本登録は既存の登録サービス（saveLottery）を再利用する。旧方式・新方式（AI）の判定ロジックには触れない。
 *  - 読み取りは点検索のみ: 候補は id、既存抽選は auto_dedupe_key（部分ユニーク索引）。マスターは名称解決が全件照合を要するため世帯の全件読み（登録サービスと同じ読み方。バッチ・種別ごとに最大1回、必要になった時だけ）。
 *  - 記録: 候補の draft.museAuto[proposal_key]（登録主体・提案ID・版・判定理由・時刻）。候補に lottery_id を結び付ける。人の確定の記録（レビュー履歴）には書かない。
 *  - 取り消し（cancelMuseRegistration）: 物理削除せずアーカイブ＋除外記録。対象の proposal_key を cancelled として残し、再送しても再登録しない。
 * 提案本文・URL全体はログに出さない。
 */
import { EMPTY_FLEX, flexInputToDb, type LotteryInput } from "@/lib/lottery-input";
import { autoDedupeKey } from "@/lib/lottery-dedupe-key";
import { SELECT_STORE_PLACEHOLDER } from "@/lib/applied-store";
import { resolveName, type MasterEntry, type Resolution } from "@/lib/master-identity/resolve";
import { loadMasterEntries } from "@/lib/server/master-identity/alias-service";
import { saveLottery, type Db } from "@/lib/server/lottery-service";
import { healLotteryChain } from "./chain-heal";
import { dispositionOf, observed, parseFlex, type Assessment } from "./sufficiency";
import type { MuseField, ValidItem } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表・列は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);

export type Route = "registered" | "provisional" | "held" | "skipped";
export interface ProposalRef { candidateId: string; key: string; proposalId: string; version: number }

/** 候補の draft.museAuto[proposal_key] に残す記録（登録主体は常に muse_auto） */
export interface MuseAutoRecord {
  action: "registered" | "duplicate_skipped" | "cancelled" | "provisional" | "held";
  /** 登録主体: Muse自動、または人の承認（I5・保留解消） */
  by: "muse_auto" | "human_approved";
  at: string;
  proposalId: string;
  version: number;
  lotteryId?: string;
  /** 判定理由（固定コード） */
  reasons: string[];
  verified: boolean;
  cancelledAt?: string;
  cancelReason?: string;
}

export interface AutoRegisterGate { on: boolean; reason: string | null }

/** 自動本登録スイッチ: MUSE_AUTO_REGISTER_DISABLED=1・設定OFF・設定なし・stage=proposals_only のいずれかで止める（受付・仮登録・保留は続く） */
export async function loadAutoRegisterGate(db: Db, householdId: string, env: Record<string, string | undefined> = process.env): Promise<AutoRegisterGate> {
  if (env.MUSE_AUTO_REGISTER_DISABLED === "1") return { on: false, reason: "switch_env_off" };
  const { data, error } = await t(db, "muse_intake_settings").select("auto_register_enabled,stage").eq("household_id", householdId).limit(1).maybeSingle();
  if (error) return { on: false, reason: "switch_unreadable" }; // 読めないときは止める側に倒す
  const s = data as { auto_register_enabled?: boolean; stage?: string } | null;
  if (!s || s.auto_register_enabled !== true) return { on: false, reason: "switch_db_off" };
  if (s.stage !== "auto_register") return { on: false, reason: "stage_proposals_only" };
  return { on: true, reason: null };
}

/** バッチ内で共有する状態（スイッチは1回・マスターは使うときに1回だけ読む） */
export class RouteContext {
  private gate: Promise<AutoRegisterGate> | null = null;
  private masters: { chain?: Promise<MasterEntry[]>; product?: Promise<MasterEntry[]> } = {};
  private stores: Promise<StoreEntry[]> | null = null;
  private profileRows: Promise<{ id: string; label: string }[]> | null = null;
  constructor(readonly db: Db, readonly householdId: string, readonly now: Date, private readonly env: Record<string, string | undefined> = process.env) {}
  autoGate = (): Promise<AutoRegisterGate> => (this.gate ??= loadAutoRegisterGate(this.db, this.householdId, this.env));
  /** 応募者の解決用プロフィール（有効なもの・id と label のみ。バッチ内で1回） */
  profiles = (): Promise<{ id: string; label: string }[]> =>
    (this.profileRows ??= (async () => {
      const r = await t(this.db, "profiles").select("id,label").eq("household_id", this.householdId).eq("active", true).limit(50);
      return r.error ? [] : ((r.data ?? []) as { id: string; label: string }[]);
    })());
  mastersOf = (kind: "chain" | "product"): Promise<MasterEntry[]> => (this.masters[kind] ??= loadMasterEntries(this.db, this.householdId, kind));
  /** 店舗マスター（必要な列だけ・バッチ内で最大1回） */
  storesOf = (): Promise<StoreEntry[]> => (this.stores ??= loadStoreEntries(this.db, this.householdId));
}

export interface StoreEntry { id: string; chainId: string; name: string; prefecture: string }
const STORE_PAGE_SIZE = 1000;
/** 世帯の店舗マスター（非表示を除く）を id・chain_id・name・prefecture だけで読む。読めなかった分は空として扱う（従来どおり系列だけで判定） */
async function loadStoreEntries(db: Db, householdId: string): Promise<StoreEntry[]> {
  const out: StoreEntry[] = [];
  for (let from = 0; ; from += STORE_PAGE_SIZE) {
    const { data, error } = await t(db, "stores").select("id,chain_id,name,prefecture").eq("household_id", householdId).is("archived_at", null).order("id", { ascending: true }).range(from, from + STORE_PAGE_SIZE - 1);
    if (error) break;
    const rows = (data ?? []) as { id: string; chain_id: string; name: string; prefecture: string | null }[];
    out.push(...rows.map((r) => ({ id: r.id, chainId: r.chain_id, name: r.name, prefecture: r.prefecture ?? "" })));
    if (rows.length < STORE_PAGE_SIZE) break;
  }
  return out;
}

/**
 * 店舗の値から店舗マスターを一意に特定する。照合は「店舗名」または「系列の名称・別名＋店舗名」の完全一致（正規化後）のみ。
 * 複数に当たるときは、系列が確定していればその系列の店舗に絞る。それでも一意でなければ null（推測しない）。
 */
export function matchStore(texts: string[], stores: StoreEntry[], chains: MasterEntry[], chainHint: string | null): StoreEntry | null {
  const wanted = new Set(texts.map(nz).filter(Boolean));
  if (wanted.size === 0) return null;
  const chainById = new Map(chains.map((c) => [c.id, c]));
  const hits = stores.filter((s) => {
    const c = chainById.get(s.chainId);
    if (!c || c.archived) return false;
    const base = nz(s.name);
    if (wanted.has(base)) return true;
    return [c.name, ...(c.aliases ?? []).map((a) => a.text)].some((n) => nz(n ?? "") && wanted.has(nz(n) + base));
  });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1 && chainHint) {
    const narrowed = hits.filter((s) => s.chainId === chainHint);
    if (narrowed.length === 1) return narrowed[0];
  }
  return null;
}

// 旧・新方式の登録案の部品（server/proposals）には依存しない（その部品の入口は静的テストで固定されているため）。同じ規約の小さな複製
const nz = (x: string): string => x.normalize("NFKC").replace(/[\s\u3000]+/g, "").toLowerCase();
/** 商品の値を「／」「/」で分ける。分けた片方が短すぎるときは1つの名前のまま */
export function productNames(value: string): string[] {
  const text = value.trim();
  if (!text) return [];
  const parts = text.split(/\s*[／/]\s*/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 && parts.every((x) => x.length >= 3) ? parts.slice(0, 8) : [text];
}
/** 店舗の値（系列名＋店舗名）を、登録済みの系列の名称・別名（最も長く一致する前方一致）で系列と店舗に分ける。分けられなければ系列は全体・店舗は空 */
export function splitChainStore(text: string, masters: MasterEntry[]): { chain: string; store: string } {
  const k = nz(text);
  let best: { name: string; len: number } | null = null;
  for (const m of masters) {
    for (const n of [m.name, ...(m.aliases ?? []).map((a) => a.text)]) {
      const nn = nz(n ?? "");
      if (nn.length >= 2 && k.startsWith(nn) && (!best || nn.length > best.len)) best = { name: m.name, len: nn.length };
    }
  }
  if (!best) return { chain: text.trim(), store: "" };
  let i = 0;
  let seen = 0;
  while (i < text.length && seen < best.len) {
    if (!/[\s\u3000]/.test(text[i])) seen += nz(text[i]).length || 1;
    i++;
  }
  return { chain: best.name, store: text.slice(i).replace(/^[\s\u3000・／/()（）【】-]+/, "").trim() };
}

const ENUM_APPLY = new Set(["web", "store", "app", "serial"]);
const ENUM_RECEIVE = new Set(["store", "shipping", "either"]);
const obsValue = (i: ValidItem, k: string): string => {
  const f: MuseField | undefined = i.fields[k];
  return observed(f) ? f.value.trim() : "";
};
/** 「店名（東京都）」形式の末尾の都道府県を分ける（無ければ都道府県は空） */
export function splitPrefecture(text: string): { name: string; prefecture: string } {
  const m = /^(.+?)\s*[（(]\s*(北海道|東京都|京都府|大阪府|[^）)]{2,3}県)\s*[）)]$/.exec(text);
  return m ? { name: m[1].trim().slice(0, 80), prefecture: m[2] } : { name: text.slice(0, 80), prefecture: "" };
}
const flexOf = (s: string) => {
  const f = parseFlex(s);
  return f ? { precision: f.precision, date: f.date, time: f.time } : { ...EMPTY_FLEX };
};

interface Resolved { storeId?: string | null; storePrefecture?: string; chainId: string | null; chainName: string; storeName: string; productIds: (string | null)[]; names: string[]; flags: string[] }

/** マスター解決（読み取りのみ）。曖昧（複数候補・似た候補）なら flags に理由を入れる。未登録（none）は公式名が観測済みのため、登録サービスが仮のマスターとして扱う */
export async function resolveMasters(ctx: RouteContext, i: ValidItem): Promise<Resolved> {
  const flags: string[] = [];
  const chains = await ctx.mastersOf("chain");
  const explicitChain = obsValue(i, "chain");
  const storeText = obsValue(i, "store");
  const split = explicitChain
    ? { chain: explicitChain, store: storeText }
    : splitChainStore(storeText, chains);
  const names = productNames(obsValue(i, "product"));
  if (names.length > 1) flags.push("srv_multi_product");

  const judge = (r: Resolution, label: string): string | null => {
    if (r.status === "matched") return r.match.masterId;
    if (r.status === "ambiguous" || r.status === "candidate") flags.push(`srv_master_ambiguous:${label}`);
    return null;
  };
  // 店舗マスターから系列を解決する（同名の系列があっても、店舗が一意に決まれば系列も決まる）。店舗の読み取りは店舗の値があるときだけ
  const chainRes = resolveName("chain", split.chain, chains);
  let store: StoreEntry | null = null;
  if (storeText) {
    const hint = chainRes.status === "matched" ? chainRes.match.masterId : null;
    store = matchStore([storeText, split.store], await ctx.storesOf(), chains, hint);
  }
  let chainId: string | null = null;
  let chainName = split.chain;
  let storeName = split.store;
  let storeId: string | null = null;
  let storePrefecture = "";
  const storeChain = store ? chains.find((c) => c.id === store.chainId) ?? null : null;
  // 店舗の系列と、明示された系列名が食い違うときは、上書きせず保留（仮登録）にする
  const agrees = (r: Resolution, id: string): boolean =>
    r.status === "matched" ? r.match.masterId === id : r.status === "ambiguous" ? r.matches.some((m) => m.masterId === id) : r.status === "candidate" ? r.candidates.some((c) => c.masterId === id) : false;
  if (store && storeChain && explicitChain && !agrees(chainRes, store.chainId)) {
    flags.push("srv_master_ambiguous:chain_store_mismatch");
  } else if (store && storeChain) {
    chainId = store.chainId;
    chainName = storeChain.name;
    storeName = store.name;
    storeId = store.id;
    storePrefecture = store.prefecture;
  } else {
    // 系列が既存マスターで分けられない（店舗の文字列しか無い）ときは、系列名を推測せず仮登録にする
    chainId = judge(chainRes, "chain");
    if (chainRes.status === "none" && !explicitChain) flags.push("srv_master_ambiguous:chain");
  }
  const products = names.length ? await ctx.mastersOf("product") : [];
  const productIds = names.map((n) => judge(resolveName("product", n, products), "product"));
  return { storeId, storePrefecture, chainId, chainName, storeName, productIds, names, flags };
}

/** 検証済みの提案 → 既存の登録フォームの入力。観測（basis=observed）の値だけを使い、不明な項目は推測で埋めない */
export function buildInput(i: ValidItem, r: Resolved, now: Date): LotteryInput {
  const v = (k: string) => obsValue(i, k);
  const selectNames = i.applyUnit === "store_select" ? v("target_stores").split(/[、,，／/\n]+/).map((x) => x.trim()).filter(Boolean).slice(0, 200).map(splitPrefecture) : [];
  const apply = v("apply_method");
  const receive = v("receive_method");
  const limit = /^\d+$/.test(v("per_person_limit")) ? Math.min(99, Math.max(1, Number(v("per_person_limit")))) : 1;
  const qtyKnown = /^\d+$/.test(v("quantity"));
  const start = parseFlex(v("apply_start"));
  const apiUrl = v("apply_url");
  const applyUrlOk = /^https?:\/\/\S+$/i.test(apiUrl) && apiUrl.length <= 2000;
  // 応募先URLも情報源URL一覧に含める（項目の申告だけで落とさない）
  const urls = [...new Set([...(i.sourceUrl ? [i.sourceUrl] : []), ...i.sourceUrls, ...(applyUrlOk ? [apiUrl] : [])])].filter((u) => u.length <= 2000).slice(0, 10);
  const storeSelect = i.applyUnit === "store_select";
  const noStore = !storeSelect && !r.storeName;
  const receiveStart = flexOf(v("receive_start"));
  const receiveDeadline = flexOf(v("receive_end"));
  const hasReceive = receiveStart.precision !== "unknown" || receiveDeadline.precision !== "unknown";
  const resultEnd = parseFlex(v("result_end"));
  const price = v("price");
  const place = v("receive_place");
  const unconfirmed: ("applyMethod" | "receiveMethod" | "limitBasis")[] = ["limitBasis"];
  if (!ENUM_APPLY.has(apply)) unconfirmed.push("applyMethod");
  if (!ENUM_RECEIVE.has(receive)) unconfirmed.push("receiveMethod");
  return {
    chain: { id: r.chainId, name: r.chainName },
    store: storeSelect ? { id: null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" } : { id: r.storeId ?? null, name: r.storeName, prefecture: r.storePrefecture ?? "" },
    noStore,
    storeMode: storeSelect ? "select_on_apply" : noStore ? "none" : "fixed",
    selectableStores: selectNames,
    multiMode: "single",
    campaignId: null,
    newCampaign: null,
    items: [{ product: { id: r.productIds[0] ?? null, name: r.names[0] }, quantity: qtyKnown ? Math.min(9999, Math.max(1, Number(v("quantity")))) : 1, unit: "box" }],
    applyStart: flexOf(v("apply_start")),
    applyDeadline: flexOf(v("deadline")),
    resultDate: flexOf(v("result_at")),
    resultEndDate: resultEnd?.date ?? "",
    procedureStart: flexOf(v("purchase_start")),
    procedureDeadline: flexOf(v("purchase_end")),
    receiveStart,
    receiveDeadline,
    // 受取の期間がある場合は、購入と受取を分けて保存する
    procedureSplit: hasReceive,
    lotteryKind: "normal",
    validUntil: "",
    receiveMethod: ENUM_RECEIVE.has(receive) ? (receive as "store" | "shipping" | "either") : "unknown",
    applyMethod: ENUM_APPLY.has(apply) ? (apply as "web" | "store" | "app" | "serial") : "unknown",
    conditionsText: v("conditions").slice(0, 2000),
    verificationText: "",
    announcementMethod: v("result_method").slice(0, 200),
    announcementMethods: [],
    announcementTarget: "unknown",
    announcementInferred: false,
    requirementTags: [],
    requirementLogic: "and",
    requirementDetails: {},
    announcementUrl: applyUrlOk ? apiUrl : "",
    sourceUrls: urls,
    eventState: start && new Date(`${start.date}T${start.precision === "date_time" ? start.time : "00:00"}:00+09:00`).getTime() <= now.getTime() ? "open" : "before",
    limitBasis: "unknown",
    limitMaxCount: limit,
    // 価格・受取場所は専用の列が無いため、メモに明記して詳細で確認できるようにする
    memo: [qtyKnown ? "Muse自動本登録" : "Muse自動本登録。数量・単位は未確認（登録値は仮置き）", price ? `価格: ${price}` : "", place ? `受取場所: ${place}` : ""].filter(Boolean).join("\n").slice(0, 2000),
    isManaged: false,
    applications: [],
    appliedAt: "",
    unconfirmedFields: unconfirmed,
  };
}

/**
 * Muse取込の登録キー。共通の autoDedupeKey は店舗マスター未登録（ID なし）の店舗を「店舗なし（none）」と同じに扱うため、
 * 店舗別の提案（例: ドラゴンスター各店）が通販の抽選や他の店舗の抽選と同じキーになり、「重複」として握りつぶされていた。
 * 店舗名があるのに ID が無いときは、キーの店舗部分を店舗名にする（形式は4区切りのまま）。
 */
export function museDedupeKey(input: LotteryInput): string | null {
  const key = autoDedupeKey(input);
  if (!key || input.store.id || input.storeMode !== "fixed" || input.noStore) return key;
  const name = nz(input.store.name).replace(/\|/g, "");
  if (!name) return key;
  const parts = key.split("|");
  if (parts.length !== 4) return key;
  parts[1] = `n:${name}`;
  return parts.join("|");
}

/** 「重複スキップ」で既存の抽選に寄せた記録が、店舗の食い違う抽選を指していないか（店舗別の提案が店舗なしの抽選に寄せられた過去の誤りの検出） */
async function dedupeLinkIsStale(ctx: RouteContext, i: ValidItem, lotteryId: string): Promise<boolean> {
  if (i.applyUnit === "store_select") return false;
  const r = await resolveMasters(ctx, i);
  if (r.flags.length > 0 || !r.storeName) return false;
  const { data } = await t(ctx.db, "lotteries").select("store_id,store_mode,archived_at").eq("household_id", ctx.householdId).eq("id", lotteryId).limit(1).maybeSingle();
  const l = data as { store_id: string | null; store_mode: string | null; archived_at: string | null } | null;
  if (!l || l.archived_at) return false;
  if (l.store_mode === "select_on_apply") return false;
  return r.storeId ? l.store_id !== r.storeId : l.store_id === null;
}

export type CandRow = { id: string; lottery_id: string | null; status: string; draft: Record<string, unknown> | null };
export const recordsOf = (c: CandRow): Record<string, MuseAutoRecord> => ((c.draft ?? {}) as { museAuto?: Record<string, MuseAutoRecord> }).museAuto ?? {};

export async function writeRecord(db: Db, householdId: string, c: CandRow, key: string, rec: MuseAutoRecord, extra: Record<string, unknown> = {}): Promise<boolean> {
  const draft = { ...(c.draft ?? {}), museAuto: { ...recordsOf(c), [key]: rec } };
  const { error } = await t(db, "collection_candidates").update({ draft, ...extra }).eq("household_id", householdId).eq("id", c.id);
  return !error;
}

const FILL_COLUMNS: { field: string; p: string; d: string; at: string }[] = [
  { field: "apply_start", p: "apply_start_precision", d: "apply_start_date", at: "apply_start_at" },
  { field: "deadline", p: "apply_deadline_precision", d: "apply_deadline_date", at: "apply_deadline_at" },
  { field: "result_at", p: "result_precision", d: "result_date", at: "result_at" },
  { field: "purchase_start", p: "procedure_start_precision", d: "procedure_start_date", at: "procedure_start_at" },
  { field: "purchase_end", p: "procedure_deadline_precision", d: "procedure_deadline_date", at: "procedure_deadline_at" },
  { field: "receive_start", p: "receive_start_precision", d: "receive_start_date", at: "receive_start_at" },
  { field: "receive_end", p: "receive_deadline_precision", d: "receive_deadline_date", at: "receive_deadline_at" },
];

/**
 * 登録済み抽選と一致した提案の観測済みの日付（応募開始・締切・発表・購入期間）で、既存抽選の「未確認（unknown）」の日付だけを補完する。
 * 既に値がある項目・アーカイブ済みの抽選は変えない（人の確定値・他の取込の値を上書きしない）。書き込みはスイッチONのときだけ。
 */
export async function fillMissingDates(ctx: RouteContext, lotteryId: string, i: ValidItem): Promise<number> {
  const wanted = FILL_COLUMNS.map((c) => ({ c, v: flexOf(obsValue(i, c.field)) })).filter((x) => x.v.precision !== "unknown");
  // 方法・条件（応募方法・受取方法・発表方法・応募条件）も、既存の抽選が未確認/空のときだけ補完する
  const apply = obsValue(i, "apply_method");
  const receive = obsValue(i, "receive_method");
  const textWanted = {
    apply_method: ENUM_APPLY.has(apply) ? apply : "",
    receive_method: ENUM_RECEIVE.has(receive) ? receive : "",
    announcement_method: obsValue(i, "result_method").slice(0, 200),
    conditions_text: obsValue(i, "conditions").slice(0, 2000),
  };
  const textKeys = (Object.keys(textWanted) as (keyof typeof textWanted)[]).filter((k) => textWanted[k]);
  if (wanted.length === 0 && textKeys.length === 0 && !parseFlex(obsValue(i, "result_end"))) return 0;
  if (!(await ctx.autoGate()).on) return 0;
  const { db, householdId } = ctx;
  const cols = ["archived_at", "unconfirmed_fields", ...textKeys, ...FILL_COLUMNS.map((c) => c.p)].join(",");
  const cur = await t(db, "lotteries").select(cols).eq("household_id", householdId).eq("id", lotteryId).limit(1).maybeSingle();
  const row = cur.data as Record<string, string | string[] | null> | null;
  if (cur.error || !row || row.archived_at) return 0;
  const patch: Record<string, unknown> = {};
  // 発表の終わり（日付のみの列）。既存が空のときだけ補う
  const endV = parseFlex(obsValue(i, "result_end"));
  if (endV) {
    const r2 = await t(db, "lotteries").select("result_end_date").eq("household_id", householdId).eq("id", lotteryId).limit(1).maybeSingle();
    if (!r2.error && r2.data && !(r2.data as { result_end_date: string | null }).result_end_date) patch.result_end_date = endV.date;
  }
  for (const { c, v } of wanted) {
    if (row[c.p] !== "unknown") continue;
    const db2 = flexInputToDb(v);
    patch[c.p] = db2.precision;
    patch[c.d] = db2.date;
    patch[c.at] = db2.at;
  }
  const dateCount = Object.keys(patch).filter((k) => k !== "result_end_date").length / 3;
  const unc = new Set(((row.unconfirmed_fields as string[] | null) ?? []));
  for (const k of textKeys) {
    const cur2 = row[k];
    const empty = cur2 == null || cur2 === "" || cur2 === "unknown";
    if (!empty) continue;
    patch[k] = textWanted[k];
    if (k === "apply_method") unc.delete("applyMethod");
    if (k === "receive_method") unc.delete("receiveMethod");
  }
  if (Object.keys(patch).length === 0) return 0;
  if (unc.size !== ((row.unconfirmed_fields as string[] | null) ?? []).length) patch.unconfirmed_fields = [...unc];
  const up = await t(db, "lotteries").update(patch).eq("household_id", householdId).eq("id", lotteryId);
  return up.error ? 0 : dateCount + textKeys.filter((k) => k in patch).length + ("result_end_date" in patch ? 1 : 0);
}

/** 振り分け。十分な案件だけが本登録に進む（スイッチ・取り消し・重複・マスターの曖昧さの確認を通ったものだけ） */
export async function routeItem(ctx: RouteContext, i: ValidItem, a: Assessment, ref: ProposalRef): Promise<Route | null> {
  const d = dispositionOf(i.decision, a);
  if (d === "not_applicable") return null;

  const { db, householdId } = ctx;
  const nowIso = ctx.now.toISOString();
  const { data, error } = await t(db, "collection_candidates").select("id,lottery_id,status,draft").eq("household_id", householdId).eq("id", ref.candidateId).limit(1).maybeSingle();
  if (error || !data) return d === "provisional" ? "provisional" : "held";
  const cand = data as CandRow;
  const recs = recordsOf(cand);
  const prior = recs[ref.key];
  // 登録済みの抽選の系列が店舗マスターと食い違う（所属未確認など）ときは、再送のたびに自動で付け替える
  const linked = prior?.lotteryId ?? cand.lottery_id;
  if (linked) await healLotteryChain(db, householdId, linked);
  // 登録済みの抽選（候補に紐付け済み）と一致する提案は、保留・仮登録に残さない。応募状況だけを反映し（呼び出し側）、提案は完了扱いにする（再送でも自動で解消される）
  // 登録済みと一致した場合は、不足している日付（発表日・購入期間など）も既存抽選へ補完する
  const fill = async () => { const id = prior?.lotteryId ?? cand.lottery_id; if (id) { try { await fillMissingDates(ctx, id, i); } catch { /* 補完の失敗は振り分けに影響させない */ } } };
  if (prior?.action === "duplicate_skipped" && prior.reasons.includes("already_registered_match")) { await fill(); return "skipped"; }
  if (cand.lottery_id && !prior && Object.keys(recs).length === 0) {
    await writeRecord(db, householdId, cand, ref.key, { by: "muse_auto", at: nowIso, proposalId: ref.proposalId, version: ref.version, verified: true, action: "duplicate_skipped", lotteryId: cand.lottery_id, reasons: ["already_registered_match"] });
    await fill();
    return "skipped";
  }
  if (d === "provisional") return "provisional";
  if (d === "held") return "held";
  // 取り消し済み・登録済み・他の経路で登録済みの候補は、再登録しない（登録済み候補として扱う）
  if (prior?.action === "cancelled") return "skipped";
  // 登録キーの一致で別の抽選に寄せた記録が、店舗の違う抽選（店舗なしの通販など）を指しているときは、今回の送信で正しい店舗の抽選として登録し直す（既存データも再送で自動解消）
  const stale = prior?.action === "duplicate_skipped" && prior.reasons.includes("dedupe_key_match") && !!prior.lotteryId && (await ctx.autoGate()).on && (await dedupeLinkIsStale(ctx, i, prior.lotteryId));
  if (!stale && (prior?.action === "registered" || prior?.action === "duplicate_skipped")) { await fill(); return "skipped"; }
  if (cand.lottery_id && Object.keys(recs).length === 0) { await fill(); return "skipped"; }

  const gate = await ctx.autoGate();
  if (!gate.on) return "held"; // スイッチOFF: 本登録だけを止める（提案は保存済み）

  const base = { by: "muse_auto" as const, at: nowIso, proposalId: ref.proposalId, version: ref.version, verified: true };
  const resolved = await resolveMasters(ctx, i);
  if (resolved.flags.length > 0) {
    const multi = resolved.flags.includes("srv_multi_product");
    if (prior?.action !== (multi ? "held" : "provisional") || prior.reasons.join() !== resolved.flags.join()) {
      await writeRecord(db, householdId, cand, ref.key, { ...base, action: multi ? "held" : "provisional", reasons: resolved.flags }, { reasons: [multi ? "Muse取込: 複数商品は自動本登録の対象外（確認待ち）" : "Muse取込: 商品・系列のマスター解決が曖昧（仮登録）"] });
    }
    return multi ? "held" : "provisional";
  }

  const input = buildInput(i, resolved, ctx.now);
  return registerInput(ctx, cand, ref, input, { by: "muse_auto", reasons: ["sufficiency_passed", "primary_source_confirmed"], note: `Muse自動本登録（根拠: 提案 v${ref.version}）` });
}

/**
 * 組み立て済みの登録入力を、既存の登録サービス（saveLottery）で1件だけ登録する共通部（I3の自動本登録・I5の人の承認が共有）。
 * auto_dedupe_key が既存の抽選と一致すれば再登録せず「重複スキップ」として記録する。並行した登録は部分ユニーク索引で防ぐ。
 */
export async function registerInput(ctx: RouteContext, cand: CandRow, ref: ProposalRef, input: LotteryInput, o: { by: MuseAutoRecord["by"]; reasons: string[]; note: string }): Promise<Route> {
  const { db, householdId } = ctx;
  const nowIso = ctx.now.toISOString();
  const base = { by: o.by, at: nowIso, proposalId: ref.proposalId, version: ref.version, verified: true };
  const key = museDedupeKey(input);
  const skipDuplicate = async (lotteryId: string, reason: string): Promise<Route> => {
    await writeRecord(db, householdId, cand, ref.key, { ...base, action: "duplicate_skipped", lotteryId, reasons: [reason] }, { status: "duplicate", job_state: "completed", ...(cand.lottery_id ? {} : { lottery_id: lotteryId }), reasons: ["Muse取込: 既存の抽選と同じため再登録しませんでした"], resolved_at: nowIso, completed_at: nowIso });
    return "skipped";
  };
  // 店舗マスターへ登録された後の再送は店舗IDのキーになるため、店舗名のキーで登録済みの抽選も同じ抽選として探す
  const nameKey = key && input.store.id && input.storeMode === "fixed" ? museDedupeKey({ ...input, store: { ...input.store, id: null } }) : null;
  if (key) {
    const ex = await t(db, "lotteries").select("id").eq("household_id", householdId).in("auto_dedupe_key", nameKey && nameKey !== key ? [key, nameKey] : [key]).is("archived_at", null).limit(1).maybeSingle();
    const id = (ex.data as { id: string } | null)?.id;
    if (id) return skipDuplicate(id, "dedupe_key_match");
  }

  const saved = await saveLottery(db, householdId, null, input, null, { asService: true, autoCollected: true });
  if (!saved.ok) return "held";
  const lotteryId = saved.value.id;
  const marked = await t(db, "lotteries").update({ source_kind: "auto", is_new: true, registration_path: "auto", ...(key ? { auto_dedupe_key: key } : {}) }).eq("id", lotteryId).eq("household_id", householdId);
  if (marked.error?.code === "23505" && key) {
    // 並行した別の受付が同じ抽選を先に登録していた: 今回の登録はアーカイブして既存を採用する
    await t(db, "lotteries").update({ archived_at: nowIso }).eq("id", lotteryId).eq("household_id", householdId);
    const ex = await t(db, "lotteries").select("id").eq("household_id", householdId).eq("auto_dedupe_key", key).is("archived_at", null).limit(1).maybeSingle();
    const id = (ex.data as { id: string } | null)?.id;
    return id ? skipDuplicate(id, "dedupe_key_conflict") : "held";
  }
  const rec: MuseAutoRecord = { ...base, action: "registered", lotteryId, reasons: o.reasons };
  const extra = { status: "auto_registered", job_state: "completed", ...(cand.lottery_id ? {} : { lottery_id: lotteryId }), reasons: [o.note], resolved_at: nowIso, completed_at: nowIso };
  // 紐付けの失敗は1回だけやり直す（抽選は保存済み。次回の再送は auto_dedupe_key で重複を検出する）
  if (!(await writeRecord(db, householdId, cand, ref.key, rec, extra))) await writeRecord(db, householdId, cand, ref.key, rec, extra);
  return "registered";
}

export type CancelResult = { ok: true; lotteryId: string; alreadyCancelled: boolean } | { ok: false; error: string };

/**
 * 誤登録の取り消し（サーバー側の仕組み。画面はI4/I5）。Muse自動で本登録した抽選をアーカイブし（物理削除しない・応募/当選/購入の履歴には触れない）、
 * 除外記録を残し、対象の proposal_key を cancelled として記録する。以後の再送では再登録しない。
 * 既存の excludeLottery は利用者のログイン（auth.uid）前提のため、サービス権限では同じ表（lottery_exclusions・アーカイブ列）へ直接書く。
 */
export async function cancelMuseRegistration(db: Db, householdId: string, candidateId: string, proposalKey: string, o: { reason?: string; now?: Date } = {}): Promise<CancelResult> {
  const now = (o.now ?? new Date()).toISOString();
  const { data, error } = await t(db, "collection_candidates").select("id,lottery_id,status,draft").eq("household_id", householdId).eq("id", candidateId).limit(1).maybeSingle();
  if (error || !data) return { ok: false, error: "候補が見つかりません" };
  const cand = data as CandRow;
  const rec = recordsOf(cand)[proposalKey];
  if (!rec || !rec.lotteryId) return { ok: false, error: "Muse自動で登録した記録がありません" };
  if (rec.action === "cancelled") return { ok: true, lotteryId: rec.lotteryId, alreadyCancelled: true };
  if (rec.action !== "registered") return { ok: false, error: "取り消せるのは自動本登録した抽選だけです" };
  const note = (o.reason ?? "Muse自動本登録の取り消し").slice(0, 500);
  const lot = await t(db, "lotteries").select("id,chain_id,store_id,archived_at").eq("household_id", householdId).eq("id", rec.lotteryId).limit(1).maybeSingle();
  if (!lot.data) return { ok: false, error: "抽選が見つかりません" };
  if (!(lot.data as { archived_at: string | null }).archived_at) {
    const up = await t(db, "lotteries").update({ archived_at: now, exclusion_reason_code: "wrong_info", exclusion_reason_note: note }).eq("household_id", householdId).eq("id", rec.lotteryId);
    if (up.error) return { ok: false, error: "抽選を取り消せませんでした" };
    await t(db, "lottery_exclusions").insert({ household_id: householdId, lottery_id: rec.lotteryId, reason: "other", note, facts: { registrationPath: "auto", source: "muse_auto", proposalKey, proposalVersion: rec.version }, excluded_by_profile_id: null });
  }
  const cancelled: MuseAutoRecord = { ...rec, action: "cancelled", cancelledAt: now, cancelReason: note, reasons: [...rec.reasons, "cancelled"] };
  const ok = await writeRecord(db, householdId, cand, proposalKey, cancelled, { status: "excluded", job_state: "skipped", reasons: ["Muse自動本登録を取り消しました（再登録しません）"], resolved_at: now });
  return ok ? { ok: true, lotteryId: rec.lotteryId, alreadyCancelled: false } : { ok: false, error: "取り消しの記録を保存できませんでした" };
}
