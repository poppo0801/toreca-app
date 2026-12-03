/**
 * 同一性の照合の相手を読む（JUDGMENT_IDENTITY_EFFICIENCY §2・PILOT_READINESS §2）。読み取りだけ（抽選・応募・履歴には一切書かない）。
 *  - 登録済みの抽選（非表示を含む。非表示は archived の印つき）と、他の候補の現行の登録案（新AIの判断）、同じ候補の他の項目の現行の登録案。
 *  - **将来の情報を混ぜない**: 評価の基準時刻（収集時刻）より後に作られた抽選・候補は比べない（この候補から旧方式が作った抽選＝自分自身も、作成が後なので入らない）。
 *  - 人が確定した抽選（手動・取り込み・応募の記録あり）は humanConfirmed（AIの判断で自動に変更しない）。
 *  - PILOT_READINESS §2-1: **読み取りの失敗・欠落を「相手なし」にしない**。1つでも読めなかった表があれば ok=false を返し、呼び出し側は「未照合」として扱う（独立・新規にしない）。
 *  - §2-3: DBの既定の返却件数（1,000件）で黙って切れないよう、ページで全件を読む（件数の上限で相手を落とさない）。
 */
import type { Db } from "@/lib/server/lottery-service";
import type { ExistingOpportunity, IdentityResult } from "@/lib/judgment/xsource/opportunity-identity";
import { IDENTITY_LABELS } from "@/lib/judgment/xsource/opportunity-identity";
import type { ProposalRecord } from "@/lib/judgment/xsource/proposal";

type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Q = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const jst = (at: string | null, d: string | null): string | null => (at ? new Date(new Date(at).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : d);
const PAGE = 1000;
/** 照合の相手の読み取りの範囲（基準時刻から遡る日数）。古い抽選は期間で別の開催回と分かるので、AIへ渡す相手の候補から外してよい。読み取りの件数では切らない */
export const IDENTITY_LOOKBACK_DAYS = 365;

/** ページで全件を読む。どこかで失敗したら null（部分の結果を返さない） */
async function allPages<T>(build: () => Q, max = 50_000): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; from < max; from += PAGE) {
    const r = (await build().range(from, from + PAGE - 1)) as { data: T[] | null; error: unknown };
    if (r.error || !r.data) return null;
    out.push(...r.data);
    if (r.data.length < PAGE) return out;
  }
  return null; // 上限を超えた（想定外の量）: 不完全として扱う
}
/** in() の対象を分けて読む（URLの長さの上限を避ける） */
async function inChunks<T>(ids: string[], build: (chunk: string[]) => Q): Promise<T[] | null> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const rows = await allPages<T>(() => build(ids.slice(i, i + 200)));
    if (!rows) return null;
    out.push(...rows);
  }
  return out;
}

export type ExistingLoad = { ok: true; items: ExistingOpportunity[] } | { ok: false; reason: string; items: ExistingOpportunity[] };

type PropRow = { proposal_key: string; candidate_id: string; item_no: number; decision: string; fields: Record<string, { value?: string | null }> | null; source_urls: string[] | null; created_at: string };
const asProposal = (p: PropRow): ExistingOpportunity => {
  const f = p.fields ?? {};
  return { id: `p:${p.proposal_key}`, kind: "proposal", chain: "", store: String(f.store?.value ?? ""), storeMode: String(f.apply_unit?.value ?? "unknown"), selectableStores: [], products: f.product?.value ? [String(f.product.value)] : [], applyStart: f.apply_start?.value ?? null, applyDeadline: f.deadline?.value ?? null, result: f.result_at?.value ?? null, sourceUrls: [...(p.source_urls ?? []), ...(String(f.apply_url?.value ?? "").startsWith("http") ? [String(f.apply_url!.value)] : [])], createdAt: p.created_at, humanConfirmed: false, decision: p.decision };
};

/**
 * 照合の相手を読む。sameCandidateExcept: 同じ候補の現行の登録案のうち、比べない項目番号（今回の実行で作り直す項目）。
 * 同じ候補の他の項目（以前の実行で完了した機会）も相手に含める（再開した候補の項目どうしの重複を見落とさない）
 */
export async function loadExistingOpportunities(db: Db, householdId: string, a: { basisAt: string; candidateId: string; mode: string; sameCandidateExcept?: ReadonlySet<number> }): Promise<ExistingLoad> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const fail = (reason: string): ExistingLoad => ({ ok: false, reason, items: [] });
  try {
    const since = new Date(new Date(a.basisAt).getTime() - IDENTITY_LOOKBACK_DAYS * 86_400_000).toISOString();
    type LRow = { id: string; chain_id: string; store_id: string; store_mode: string | null; selectable_stores: unknown; apply_start_date: string | null; apply_start_at: string | null; apply_deadline_date: string | null; apply_deadline_at: string | null; result_date: string | null; result_at: string | null; source_urls: string[] | null; source_kind: string; created_at: string; archived_at: string | null };
    const L = await allPages<LRow>(() => t("lotteries").select("id,chain_id,store_id,store_mode,selectable_stores,apply_start_date,apply_start_at,apply_deadline_date,apply_deadline_at,result_date,result_at,source_urls,source_kind,created_at,archived_at").eq("household_id", householdId).lte("created_at", a.basisAt).gte("created_at", since).order("created_at", { ascending: true }).order("id", { ascending: true }));
    if (!L) return fail("lotteries_read_failed");
    const out: ExistingOpportunity[] = [];
    if (L.length) {
      const ids = L.map((l) => l.id);
      const IT = await inChunks<{ lottery_id: string; product_id: string }>(ids, (c) => t("lottery_items").select("lottery_id,product_id").in("lottery_id", c).order("lottery_id").order("product_id"));
      const CH = await allPages<{ id: string; name: string }>(() => t("chains").select("id,name").eq("household_id", householdId).order("id"));
      const ST = await allPages<{ id: string; name: string }>(() => t("stores").select("id,name").eq("household_id", householdId).order("id"));
      const AP = await inChunks<{ lottery_id: string }>(ids, (c) => t("applications").select("lottery_id").in("lottery_id", c).order("lottery_id"));
      if (!IT || !CH || !ST || !AP) return fail("lottery_details_read_failed");
      const pids = [...new Set(IT.map((x) => x.product_id))];
      const PR = pids.length ? await inChunks<{ id: string; official_name: string }>(pids, (c) => t("products").select("id,official_name").in("id", c).order("id")) : [];
      if (!PR) return fail("products_read_failed");
      const chain = new Map(CH.map((c) => [c.id, c.name]));
      const store = new Map(ST.map((s) => [s.id, s.name]));
      const prod = new Map(PR.map((p) => [p.id, p.official_name]));
      const items = new Map<string, string[]>();
      for (const x of IT) items.set(x.lottery_id, [...(items.get(x.lottery_id) ?? []), prod.get(x.product_id) ?? ""]);
      const applied = new Set(AP.map((x) => x.lottery_id));
      for (const l of L)
        out.push({
          id: l.id,
          kind: "lottery",
          chain: chain.get(l.chain_id) ?? "",
          store: store.get(l.store_id) ?? "",
          storeMode: l.store_mode ?? "fixed",
          selectableStores: Array.isArray(l.selectable_stores) ? (l.selectable_stores as unknown[]).map((s) => (typeof s === "string" ? s : String((s as { name?: string })?.name ?? ""))).filter(Boolean).slice(0, 60) : [],
          products: items.get(l.id) ?? [],
          applyStart: jst(l.apply_start_at, l.apply_start_date),
          applyDeadline: jst(l.apply_deadline_at, l.apply_deadline_date),
          result: jst(l.result_at, l.result_date),
          sourceUrls: l.source_urls ?? [],
          createdAt: l.created_at,
          humanConfirmed: l.source_kind !== "auto" || applied.has(l.id),
          ...(l.archived_at && l.archived_at <= a.basisAt ? { archived: true } : {}),
        });
    }
    // 他の候補の現行の登録案（基準時刻より前に作られた候補だけ。新AIの判断どうしの重複を見つける）
    const C = await allPages<{ id: string; status: string }>(() => t("collection_candidates").select("id,status").eq("household_id", householdId).lt("created_at", a.basisAt).gte("created_at", since).neq("id", a.candidateId).order("id"));
    const P = await allPages<PropRow>(() => t("registration_proposals").select("proposal_key,candidate_id,item_no,decision,fields,source_urls,created_at").eq("household_id", householdId).eq("mode", a.mode).is("superseded_at", null).in("decision", ["register", "tentative"]).order("id"));
    if (!C || !P) return fail("proposals_read_failed");
    // 除外・期限切れの候補の登録案は、登録されていない終わった情報。照合の相手にしない（一括整理で除外した候補が、新しい登録を止めていた。2026-12）。
    // 利用者が自分で対象外にした候補は loadLiveTargets が状態つきで渡す
    const cids = new Set(C.filter((c) => !DEAD_STATUS.has(c.status)).map((c) => c.id));
    for (const p of P) {
      if (cids.has(p.candidate_id)) out.push(asProposal(p));
      // 同じ候補の他の項目（以前の実行で完了した機会）。今回作り直す項目は除く
      else if (p.candidate_id === a.candidateId && !a.sameCandidateExcept?.has(p.item_no)) out.push(asProposal(p));
    }
    return { ok: true, items: out };
  } catch {
    return fail("read_exception");
  }
}

/** 同一性の結果を登録案の項目（fields._identity）に書く。fields の大きさの上限に収まるよう短くする */
export function compactIdentity(id: IdentityResult) {
  return { relation: id.relation, targetId: id.targetId, action: id.action, why: id.why.slice(0, 300), verified: id.verified, needsHuman: id.needsHuman, ...(id.pending ? { pending: id.pending } : {}), issues: id.issues.slice(0, 6), retrieved: id.retrieved, candidates: id.candidates.slice(0, 12).map((c) => ({ id: c.id, kind: c.kind, signals: c.signals, score: c.score })), judgments: id.judgments.slice(0, 5).map((j) => ({ targetId: j.targetId, relation: j.relation, why: j.why.slice(0, 200), diffs: j.diffs.slice(0, 4).map((d) => d.slice(0, 120)), cites: j.cites.slice(0, 4) })), costJpy: id.costJpy, model: id.model }; // 時刻は入れない（同じ入力の再評価で新しい版を作らない＝冪等）。照合の時刻は登録案の行の judged_at
}
export function identityField(id: IdentityResult) {
  return { value: id.pending ? "未照合" : `${IDENTITY_LABELS[id.relation]}${id.targetId ? `（${id.targetId.startsWith("p:") ? "別の候補の登録案" : "登録済みの抽選"}）` : ""}`, basis: "inferred", quote: null, evidence: null, support: "no_value", identity: compactIdentity(id) };
}
export function attachIdentity(r: ProposalRecord, id: IdentityResult): void {
  (r.fields as Record<string, unknown>)._identity = identityField(id);
}

/** 登録されないまま終わった候補の状態（照合の相手にしない） */
const DEAD_STATUS: ReadonlySet<string> = new Set(["excluded", "expired"]);

export type LiveTarget = ExistingOpportunity & { state: "registered" | "hidden" | "unregistered" | "excluded_by_user" };
/**
 * 最終判断（finalize）で照らす相手を、**いまの時点**で読む。候補の状態を区別する:
 *  - 登録済みの抽選（registered）・利用者が一覧から隠した抽選（hidden）
 *  - まだ登録されていない候補の登録案（unregistered）・利用者が自分で対象外にした候補（excluded_by_user）
 *  - 一括整理・AIの判断・期限切れで除外した候補は渡さない。登録・結び付け済みの候補は抽選そのもので照らすので渡さない
 * self: 自分自身の登録案（proposal_key）。skipKeys: 同じ候補で処理済みの項目
 */
export async function loadLiveTargets(db: Db, householdId: string, a: { now: Date; candidateId: string; skipKeys: ReadonlySet<string> }): Promise<{ ok: true; items: LiveTarget[] } | { ok: false; reason: string }> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const base = await loadExistingOpportunities(db, householdId, { basisAt: a.now.toISOString(), candidateId: a.candidateId, mode: "real" });
  if (!base.ok) return { ok: false, reason: base.reason };
  try {
    const since = new Date(a.now.getTime() - IDENTITY_LOOKBACK_DAYS * 86_400_000).toISOString();
    const P = await allPages<PropRow>(() => t("registration_proposals").select("proposal_key,candidate_id,item_no,decision,fields,source_urls,created_at").eq("household_id", householdId).eq("mode", "real").is("superseded_at", null).in("decision", ["register", "tentative"]).order("id"));
    const C = await allPages<{ id: string; status: string; manual_state: string | null; reasons: unknown }>(() => t("collection_candidates").select("id,status,manual_state,reasons").eq("household_id", householdId).gte("created_at", since).order("id"));
    if (!P || !C) return { ok: false, reason: "candidates_read_failed" };
    const byId = new Map(C.map((c) => [c.id, c]));
    const byUser = (c: { manual_state: string | null; reasons: unknown }): boolean => c.manual_state === "dismissed" || (Array.isArray(c.reasons) && c.reasons.some((r) => typeof r === "string" && r.startsWith("利用者が")));
    const out: LiveTarget[] = base.items.filter((x) => x.kind === "lottery").map((x) => ({ ...x, state: x.archived ? ("hidden" as const) : ("registered" as const) }));
    for (const p of P) {
      if (p.candidate_id === a.candidateId && a.skipKeys.has(p.proposal_key)) continue;
      const c = byId.get(p.candidate_id);
      if (!c) continue;
      if (c.status === "pending") out.push({ ...asProposal(p), state: "unregistered" });
      else if (c.status === "excluded" && byUser(c)) out.push({ ...asProposal(p), state: "excluded_by_user" });
    }
    return { ok: true, items: out };
  } catch {
    return { ok: false, reason: "read_exception" };
  }
}
