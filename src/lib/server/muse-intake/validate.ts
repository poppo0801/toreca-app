/**
 * I2: Muse取込の入力検証（純粋関数・DBに触れない）。DBのCHECKに当たる前に理由コードで返す。
 * 意味の判断はしない（Museが判定済み）。客観的な形式だけを見る: 列挙値・長さ・URL形式・日時・引用の有無・キーの許可リスト。
 * 提案本文・URL全体を理由やログに含めない（理由は固定コードのみ）。
 */
import { createHash } from "node:crypto";
import { normalizeUrl } from "@/lib/collector/listing";
import { FIELD_KEYS, LOTTERY_FIELDS } from "@/lib/judgment/xsource/lottery-fields";
import { proposalKey } from "@/lib/judgment/xsource/proposal";

export const MAX_BATCH_ITEMS = 50;
export const MAX_BODY_BYTES = 256 * 1024;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown, max: number, min = 0): x is string => typeof x === "string" && x.length >= min && x.length <= max;

/** キー順に依らない JSON（要求の同一判定・入力ハッシュ用） */
export const stableJson = (x: unknown): string =>
  JSON.stringify(x, (_k, v) => (isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));

export type Reason =
  | "invalid_item" | "unknown_property" | "identity_missing" | "invalid_x_post_id" | "invalid_url" | "too_many_urls"
  | "invalid_item_no" | "invalid_item_label" | "invalid_title" | "invalid_decision" | "invalid_apply_unit" | "invalid_apply_unit_basis"
  | "invalid_held_reasons" | "invalid_end_reason" | "invalid_unknowns" | "invalid_fetched_at"
  | "invalid_applications" | "invalid_fields" | "invalid_field_key" | "invalid_field_value" | "invalid_basis" | "invalid_absence" | "observed_needs_evidence" | "fields_too_large";

export type Basis = "observed" | "inferred" | "unknown";
export interface MuseField { value: string | null; basis: Basis; quote: string | null; evidence: string | null; evidence_url: string | null; absence?: string }

/** 応募状況（任意）。applicant はプロフィールの表示名（label）。購入済みは金額・数量を伴う購入記録になるため対象外 */
export const APPLICATION_STATUSES = ["applied", "won", "lost"] as const;
export interface MuseApplication { applicant: string; status: (typeof APPLICATION_STATUSES)[number]; appliedAt: string | null }

export interface ValidItem {
  xPostId: string | null;
  /** 正規化済み source_url（候補の特定に使う） */
  sourceUrl: string | null;
  sourceUrls: string[];
  title: string;
  itemNo: number;
  itemLabel: string;
  decision: "register" | "tentative" | "exclude" | "none";
  heldReasons: string[];
  endReason: string | null;
  fields: Record<string, MuseField>;
  applyUnit: "one_form_one" | "store_select" | "per_store" | "per_product" | "unknown";
  applyUnitBasis: Basis;
  unknowns: { what: string; why: string }[];
  fetchedAt: string | null;
  /** 応募状況（任意。空なら応募の記録には触れない） */
  applications: MuseApplication[];
}

const ITEM_KEYS = new Set(["x_post_id", "source_url", "source_urls", "title", "item_no", "item_label", "decision", "held_reasons", "end_reason", "fields", "apply_unit", "apply_unit_basis", "unknowns", "fetched_at", "applications"]);
const FIELD_PROPS = new Set(["value", "basis", "quote", "evidence", "evidence_url", "absence"]);
const DECISIONS = ["register", "tentative", "exclude", "none"] as const;
const APPLY_UNITS = ["one_form_one", "store_select", "per_store", "per_product", "unknown"] as const;
const BASES = ["observed", "inferred", "unknown"] as const;
const ABSENCE = ["not_stated", "not_announced", "anytime", "unreadable"] as const;
const ENUM_BY_KEY = new Map(LOTTERY_FIELDS.filter((f) => f.values).map((f) => [f.key, f.values as readonly string[]]));

/** http/https のみ。正規化できない・500文字超は null */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  if (!/^https?:\/\//i.test(raw.trim())) return null;
  const n = normalizeUrl(raw);
  return n && n.length <= 500 ? n : null;
}

const validDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s));

export function validateItem(raw: unknown): { ok: true; item: ValidItem } | { ok: false; reason: Reason } {
  const bad = (reason: Reason) => ({ ok: false as const, reason });
  if (!isObj(raw)) return bad("invalid_item");
  // household_id など、未知のプロパティは受け付けない（世帯は必ずトークンから決まる）
  for (const k of Object.keys(raw)) if (!ITEM_KEYS.has(k)) return bad("unknown_property");

  let xPostId: string | null = null;
  if (raw.x_post_id != null) {
    if (typeof raw.x_post_id !== "string" || !/^[0-9]{1,25}$/.test(raw.x_post_id)) return bad("invalid_x_post_id");
    xPostId = raw.x_post_id;
  }
  let sourceUrl: string | null = null;
  if (raw.source_url != null) {
    sourceUrl = safeUrl(raw.source_url);
    if (!sourceUrl) return bad("invalid_url");
  }
  const sourceUrls: string[] = [];
  if (raw.source_urls != null) {
    if (!Array.isArray(raw.source_urls)) return bad("invalid_url");
    if (raw.source_urls.length > 5) return bad("too_many_urls");
    for (const u of raw.source_urls) {
      const n = safeUrl(u);
      if (!n) return bad("invalid_url");
      if (!sourceUrls.includes(n)) sourceUrls.push(n);
    }
  }
  if (!xPostId && !sourceUrl) return bad("identity_missing");

  const itemNo = raw.item_no == null ? 1 : raw.item_no;
  if (typeof itemNo !== "number" || !Number.isInteger(itemNo) || itemNo < 1 || itemNo > 999) return bad("invalid_item_no");
  const itemLabel = raw.item_label == null ? "" : raw.item_label;
  if (!str(itemLabel, 120)) return bad("invalid_item_label");
  const title = raw.title == null ? "" : raw.title;
  if (!str(title, 200)) return bad("invalid_title");
  if (typeof raw.decision !== "string" || !(DECISIONS as readonly string[]).includes(raw.decision)) return bad("invalid_decision");
  const applyUnit = raw.apply_unit == null ? "unknown" : raw.apply_unit;
  if (typeof applyUnit !== "string" || !(APPLY_UNITS as readonly string[]).includes(applyUnit)) return bad("invalid_apply_unit");
  const applyUnitBasis = raw.apply_unit_basis == null ? "unknown" : raw.apply_unit_basis;
  if (typeof applyUnitBasis !== "string" || !(BASES as readonly string[]).includes(applyUnitBasis)) return bad("invalid_apply_unit_basis");

  const held = raw.held_reasons == null ? [] : raw.held_reasons;
  if (!Array.isArray(held) || held.length > 16 || !held.every((h) => str(h, 80, 1))) return bad("invalid_held_reasons");
  const endReason = raw.end_reason == null ? null : raw.end_reason;
  if (endReason !== null && !str(endReason, 40, 1)) return bad("invalid_end_reason");
  const unknownsRaw = raw.unknowns == null ? [] : raw.unknowns;
  if (!Array.isArray(unknownsRaw) || unknownsRaw.length > 12 || !unknownsRaw.every((u) => isObj(u) && str(u.what, 80, 1) && str(u.why, 200))) return bad("invalid_unknowns");
  let fetchedAt: string | null = null;
  if (raw.fetched_at != null) {
    if (typeof raw.fetched_at !== "string" || !validDate(raw.fetched_at)) return bad("invalid_fetched_at");
    fetchedAt = new Date(raw.fetched_at).toISOString();
  }

  const applications: MuseApplication[] = [];
  if (raw.applications != null) {
    if (!Array.isArray(raw.applications) || raw.applications.length > 10) return bad("invalid_applications");
    for (const a of raw.applications) {
      if (!isObj(a) || Object.keys(a).some((k) => !["applicant", "status", "applied_at"].includes(k))) return bad("invalid_applications");
      if (!str(a.applicant, 20, 1) || !a.applicant.trim()) return bad("invalid_applications");
      if (typeof a.status !== "string" || !(APPLICATION_STATUSES as readonly string[]).includes(a.status)) return bad("invalid_applications");
      // 実際の応募日時（JST・分まで）。不明なら省略（現在時刻で補わない）
      if (a.applied_at != null && (typeof a.applied_at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.applied_at) || Number.isNaN(Date.parse(`${a.applied_at}:00+09:00`)))) return bad("invalid_applications");
      const applicant = a.applicant.trim();
      if (applications.some((x) => x.applicant === applicant)) return bad("invalid_applications");
      applications.push({ applicant, status: a.status as MuseApplication["status"], appliedAt: (a.applied_at as string | null | undefined) ?? null });
    }
  }

  if (!isObj(raw.fields)) return bad("invalid_fields");
  const fields: Record<string, MuseField> = {};
  for (const [k, v] of Object.entries(raw.fields)) {
    if (!FIELD_KEYS.includes(k)) return bad("invalid_field_key");
    if (!isObj(v)) return bad("invalid_field_value");
    for (const p of Object.keys(v)) if (!FIELD_PROPS.has(p)) return bad("invalid_field_value");
    const value = v.value == null ? null : v.value;
    if (value !== null && !str(value, 500)) return bad("invalid_field_value");
    const enumValues = ENUM_BY_KEY.get(k);
    if (typeof value === "string" && enumValues && !enumValues.includes(value)) return bad("invalid_field_value");
    if (typeof v.basis !== "string" || !(BASES as readonly string[]).includes(v.basis)) return bad("invalid_basis");
    const quote = v.quote == null ? null : v.quote;
    const evidence = v.evidence == null ? null : v.evidence;
    if ((quote !== null && !str(quote, 1000)) || (evidence !== null && !str(evidence, 500))) return bad("invalid_field_value");
    let evidenceUrl: string | null = null;
    if (v.evidence_url != null) {
      evidenceUrl = safeUrl(v.evidence_url);
      if (!evidenceUrl) return bad("invalid_url");
    }
    if (v.absence != null && (typeof v.absence !== "string" || !(ABSENCE as readonly string[]).includes(v.absence))) return bad("invalid_absence");
    // 観測（observed）は根拠（引用かURL）が必要。根拠の無い観測は受け付けない
    if (v.basis === "observed" && value !== null && !(quote && quote.trim()) && !evidenceUrl) return bad("observed_needs_evidence");
    fields[k] = { value, basis: v.basis as Basis, quote, evidence, evidence_url: evidenceUrl, ...(v.absence ? { absence: v.absence as string } : {}) };
  }
  if (JSON.stringify(fields).length > 15000) return bad("fields_too_large");
  // 登録（register）・仮登録（tentative）は全項目の申告が必須。キー欠落・「不明なのに記載状態（absence）が無い」申告は受け付けない
  if (raw.decision === "register" || raw.decision === "tentative") {
    for (const key of FIELD_KEYS) {
      const f = fields[key];
      if (!f) return bad("invalid_fields");
      const empty = f.value === null || !f.value.trim();
      if (empty && (f.basis !== "unknown" || !f.absence)) return bad("invalid_fields");
    }
  }

  return {
    ok: true,
    item: {
      xPostId, sourceUrl, sourceUrls, title, itemNo, itemLabel, decision: raw.decision as ValidItem["decision"], heldReasons: held as string[],
      endReason, fields, applyUnit: applyUnit as ValidItem["applyUnit"], applyUnitBasis: applyUnitBasis as Basis,
      unknowns: unknownsRaw as { what: string; why: string }[], fetchedAt, applications,
    },
  };
}

/** 候補の dedupe_key（サーバー算出）。既存の収集と同じ規約: X投稿は x:<ID>、それ以外は正規化URL */
export const dedupeKeyOf = (i: Pick<ValidItem, "xPostId" | "sourceUrl">): string => (i.xPostId ? `x:${i.xPostId}` : (i.sourceUrl as string)).slice(0, 500);

/** 登録案の識別（サーバー算出。クライアントの申告は受け付けない） */
export const proposalKeyOf = (candidateId: string, i: ValidItem): string => proposalKey(candidateId, i.xPostId, i.itemNo);

/** 入力ハッシュ（先頭16桁）。内容が同じなら同じ値。取得時刻（fetched_at）は入力の同一判定に含めない */
export function inputHashOf(i: ValidItem): string {
  const { fetchedAt: _f, applications, ...rest } = i;
  void _f;
  // 応募状況が無い提案は、この項目の追加前と同じ入力ハッシュにする（再送で版が増えない）
  return sha(stableJson(applications.length ? { ...rest, applications } : rest)).slice(0, 16);
}

export const requestHashOf = (body: unknown): string => sha(stableJson(body));

/** バッチ全体の形式。失敗は全体拒否（validation_failed） */
export function validateEnvelope(body: unknown): { ok: true; batchId: string; idempotencyKey: string; items: unknown[] } | { ok: false; message: string } {
  if (!isObj(body)) return { ok: false, message: "本文はJSONオブジェクトにしてください" };
  for (const k of Object.keys(body)) if (!["batch_id", "idempotency_key", "proposals"].includes(k)) return { ok: false, message: `未対応のプロパティ: ${k.slice(0, 40)}` };
  if (!str(body.batch_id, 100, 1)) return { ok: false, message: "batch_id は1〜100文字の文字列です" };
  if (!str(body.idempotency_key, 200, 1)) return { ok: false, message: "idempotency_key は1〜200文字の文字列です" };
  if (!Array.isArray(body.proposals) || body.proposals.length < 1) return { ok: false, message: "proposals は1件以上の配列です" };
  if (body.proposals.length > MAX_BATCH_ITEMS) return { ok: false, message: `proposals は${MAX_BATCH_ITEMS}件までです` };
  return { ok: true, batchId: body.batch_id, idempotencyKey: body.idempotency_key, items: body.proposals };
}
