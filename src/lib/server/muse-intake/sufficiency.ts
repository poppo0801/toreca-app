/**
 * I3: 「十分」基準のサーバー側再検証（純粋関数・DBに触れない）。
 * クライアント申告の decision=register だけでは本登録しない。客観的に確認できる条件（根拠の有無・列挙値・日時の整合・URL区分・未解決事項の名前）だけを見る。
 * 意味の判断（その案件が抽選か・同じ案件か）はMuseの判定を受け付けるだけで、ここでは上書きしない。
 * 理由は固定コード（srv_ 接頭）のみ。提案本文・URL全体を理由に含めない。
 *
 * 「X投稿のみを根拠とする案件」の判定: I2の受付形式には verified の申告欄が無いため、サーバーが「X以外の一次情報のURL」の有無から導く
 * （項目の source_url / source_urls / 必須項目の evidence_url のうち X・twitter・t.co 以外が1つも無ければ X のみ）。
 */
import { FIELD_LABELS } from "@/lib/judgment/xsource/lottery-fields";
import type { MuseField, ValidItem } from "./validate";

export type UrlStatus = "url_from_item" | "short_unexpanded" | "shared_only_unverified" | "url_missing";

/** 本登録に必要な項目（fields のキー）。数量・価格などは含めない（不明のまま登録可） */
export const REQUIRED_FIELDS = ["product", "store", "deadline", "apply_method"] as const;
/** 値が無いとき、記載なし／未発表の申告が要る日付項目（読めない・申告なしは保留） */
export const DATE_ABSENCE_FIELDS = ["result_at", "purchase_end"] as const;
const DATE_ABSENCE_OK: ReadonlySet<string> = new Set(["not_stated", "not_announced"]);
/** 未解決事項（unknowns）がこれらの項目に及ぶときは、登録可否を左右するため保留にする */
export const BLOCKING_UNKNOWN_KEYS = ["product", "store", "chain", "target_stores", "deadline", "apply_unit", "apply_method", "store_location", "sales_channel"] as const;

const X_HOSTS = /^(?:[a-z0-9-]+\.)*(?:x\.com|twitter\.com|t\.co)$/i;
const hostOf = (u: string): string | null => {
  try {
    return new URL(u).hostname;
  } catch {
    return null;
  }
};
export const isXUrl = (u: string): boolean => {
  const h = hostOf(u);
  return !!h && X_HOSTS.test(h);
};

const nonEmpty = (s: string | null | undefined): s is string => typeof s === "string" && s.trim().length > 0;
/** basis=observed で、引用か証拠URLの根拠が付いた値があるか */
export function observed(f: MuseField | undefined): f is MuseField & { value: string } {
  return !!f && nonEmpty(f.value) && f.basis === "observed" && (nonEmpty(f.quote) || nonEmpty(f.evidence_url));
}

export interface Flex {
  precision: "date_only" | "date_time";
  date: string;
  time: string;
}
/** 「YYYY-MM-DD」「YYYY-MM-DD HH:mm」（T区切りも可）だけを受ける。存在しない日付・時刻は null（推測で補わない） */
export function parseFlex(v: string | null | undefined): Flex | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec((v ?? "").trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  if (m[4] !== undefined && (+m[4] > 23 || +m[5] > 59)) return null;
  return m[4] === undefined ? { precision: "date_only", date: `${m[1]}-${m[2]}-${m[3]}`, time: "" } : { precision: "date_time", date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}
/** 比較用の時刻（JST。日付のみは当日の終わり=その日いっぱい有効として扱う） */
export const flexEndMs = (f: Flex): number => new Date(`${f.date}T${f.precision === "date_time" ? f.time : "23:59"}:00+09:00`).getTime() + (f.precision === "date_only" ? 59_000 : 0);
const flexStartMs = (f: Flex): number => new Date(`${f.date}T${f.precision === "date_time" ? f.time : "00:00"}:00+09:00`).getTime();

export interface Assessment {
  /** 不足・矛盾（srv_ 接頭の固定コード）。空なら内容は「十分」 */
  reasons: string[];
  /** サーバーが導いた検証済み（必須項目がすべて observed＋一次情報あり）。reasons が空のときだけ true */
  verified: boolean;
  /** X以外の一次情報のURLがあるか */
  primarySource: boolean;
}

const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
const blockingUnknown = (what: string): string | null => {
  const w = normalize(what);
  for (const k of BLOCKING_UNKNOWN_KEYS) if (w.includes(k) || w.includes(normalize(FIELD_LABELS[k] ?? "\u0000"))) return k;
  return null;
};

export function assessItem(item: ValidItem, urlStatus: UrlStatus, now: Date): Assessment {
  const reasons: string[] = [];
  const add = (r: string) => {
    if (!reasons.includes(r)) reasons.push(r);
  };
  const f = item.fields;

  // 必須項目: すべて basis=observed＋根拠（引用か証拠URL）
  for (const k of REQUIRED_FIELDS) {
    if (observed(f[k])) continue;
    const present = !!f[k] && nonEmpty(f[k].value);
    add(present ? `srv_not_observed:${k}` : `srv_missing:${k}`);
  }
  // 発表日・購入期限: 値が無いときは「記載なし／未発表」と申告されたものだけ本登録できる。読めない・申告なしは保留（一次情報に本当に記載が無い案件は止めない）
  for (const k of DATE_ABSENCE_FIELDS) {
    const fk = f[k];
    if (fk && nonEmpty(fk.value)) continue;
    if (fk?.absence === "unreadable") add(`srv_unreadable:${k}`);
    else if (!fk?.absence || !DATE_ABSENCE_OK.has(fk.absence)) add(`srv_missing:${k}`);
  }
  // 応募単位: 判定済みで、根拠が観測（store_select と per_store の区別を含む）
  if (item.applyUnit === "unknown") add("srv_missing:apply_unit");
  else if (item.applyUnitBasis !== "observed") add("srv_not_observed:apply_unit");
  // 店舗選択式は、選択可能な店舗の列挙が要る
  if (item.applyUnit === "store_select" && !observed(f.target_stores)) add("srv_missing:target_stores");
  // 対象地域から応募可能であること（販売経路・所在地・対象店舗のいずれかが観測で確認できる）
  const regionOk = (observed(f.sales_channel) && (f.sales_channel.value === "online" || f.sales_channel.value === "both")) || observed(f.store_location) || observed(f.target_stores);
  if (!regionOk) add("srv_region_unconfirmed");

  // 日時: 解釈できること・過去でないこと・応募開始より前でないこと
  const dl = observed(f.deadline) ? parseFlex(f.deadline.value) : null;
  if (observed(f.deadline) && !dl) add("srv_deadline_unparseable");
  // 応募済み・当落の記録（applications つき）は締切後こそ意味があるため、締切経過では保留にしない
  if (dl && flexEndMs(dl) <= now.getTime() && item.applications.length === 0) add("srv_deadline_past");
  if (dl && observed(f.apply_start)) {
    const st = parseFlex(f.apply_start.value);
    if (!st) add("srv_apply_start_unparseable");
    else if (flexEndMs(dl) < flexStartMs(st)) add("srv_deadline_before_start");
  }

  // 一次情報: X以外のURLが1つも無ければ本登録しない
  const urls = [...(item.sourceUrl ? [item.sourceUrl] : []), ...item.sourceUrls, ...REQUIRED_FIELDS.map((k) => f[k]?.evidence_url).filter(nonEmpty)];
  const primarySource = urls.some((u) => !isXUrl(u));
  if (!primarySource) add(item.xPostId || urls.some(isXUrl) ? "srv_x_only_source" : "srv_no_primary_source");
  // 応募先URLの出所
  if (urlStatus !== "url_from_item") add(`srv_${urlStatus}`);

  // 未解決事項に、登録可否を左右する項目が残っていない（数量・価格の不明は可）
  for (const u of item.unknowns) {
    const k = blockingUnknown(u.what);
    if (k) add(`srv_unknown:${k}`);
  }
  return { reasons, verified: reasons.length === 0, primarySource };
}

/** 保存用の held_reasons: サーバーの理由を先頭に、Museの申告を続ける（DBの上限16件） */
export const mergeHeldReasons = (server: readonly string[], muse: readonly string[]): string[] => [...new Set([...server, ...muse])].map((r) => r.slice(0, 80)).slice(0, 16);

export type Disposition = "register_candidate" | "provisional" | "held" | "not_applicable";
/** Museの判定とサーバーの再検証から、振り分けの区分を決める（スイッチ・重複・マスターの解決は後段） */
export function dispositionOf(decision: ValidItem["decision"], a: Assessment): Disposition {
  if (decision === "exclude" || decision === "none") return "not_applicable";
  if (decision === "tentative") return "provisional";
  return a.reasons.length === 0 ? "register_candidate" : "held";
}
