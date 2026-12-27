/**
 * I2/I3: Muse取込の受付（バッチ処理）と振り分け。
 * 書き込み先: collection_candidates（Muse由来候補の作成のみ）・registration_proposals（registration_proposal_replace 経由）・muse_intake_batches。
 * 読み取りは、候補・提案・冪等キーは索引経由の点検索（dedupe_key の unique、proposal_key の現行版 unique、(household_id, idempotency_key) の unique）。
 * 例外: 名称解決のための世帯のマスター（系列・商品と別名）は全件読み（バッチごと・種別ごとに最大1回。必要になった種別だけ。register.ts の RouteContext）。表記揺れ・前方一致の判定が全マスターとの照合を要するため。
 */
import { createHash } from "node:crypto";
import type { Db } from "@/lib/server/lottery-service";
import { RouteContext, routeItem, type Route } from "./register";
import { applyForItem, emptyApplicationCounts, type ApplicationCounts } from "./applications";
import { assessItem, mergeHeldReasons, type UrlStatus } from "./sufficiency";
import { dedupeKeyOf, inputHashOf, proposalKeyOf, requestHashOf, validateEnvelope, validateItem, type Reason, type ValidItem } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);

export const RATE_PER_MINUTE = 10;
export const RATE_PER_DAY = 200;

export type IntakeCode = "unauthorized" | "forbidden_scope" | "intake_disabled" | "validation_failed" | "idempotency_conflict" | "rate_limited" | "payload_too_large" | "not_found" | "server_error";
/** I3: 振り分けの件数内訳（本登録・仮登録・保留・スキップ）。exclude/none の提案はどれにも数えない */
export interface RegistrationCounts { registered: number; provisional: number; held: number; skipped: number }
export const emptyRegistration = (): RegistrationCounts => ({ registered: 0, provisional: 0, held: 0, skipped: 0 });
export interface Summary { accepted: number; unchanged: number; superseded: number; rejected: { index: number; reason: Reason | "storage_failed" | "candidate_failed" }[]; registration: RegistrationCounts; /** 応募状況の反映件数（applied=新規に記録・unchanged=同じ内容で変更なし・conflict=反映できず理由を候補に記録・pending=抽選が未確定で後日の再送待ち） */ applications: ApplicationCounts & { pending: number } }

export type BatchOutcome =
  | { kind: "ok"; replayed: boolean; batchId: string; summary: Summary }
  | { kind: "error"; status: number; code: IntakeCode; message: string; retryAfter?: number };

type Rej = Summary["rejected"][number]["reason"];

/** 候補の特定（優先順: x_post_id一致 → source_url正規化一致 → なければMuse由来として新規作成） */
async function resolveCandidate(db: Db, householdId: string, i: ValidItem): Promise<string | null> {
  const find = async (key: string): Promise<string | null> => {
    const { data } = await t(db, "collection_candidates").select("id").eq("household_id", householdId).eq("dedupe_key", key).limit(1).maybeSingle();
    return (data as { id: string } | null)?.id ?? null;
  };
  if (i.xPostId) {
    const id = await find(`x:${i.xPostId}`);
    if (id) return id;
  }
  if (i.sourceUrl) {
    const id = await find(i.sourceUrl.slice(0, 500));
    if (id) return id;
  }
  const key = dedupeKeyOf(i);
  const row = {
    household_id: householdId,
    dedupe_key: key,
    source_url: i.sourceUrl,
    x_post_id: i.xPostId,
    title: (i.title || i.itemLabel || i.sourceUrl || key).slice(0, 200),
    // 結果は「確認待ち」。収集ワーカー（旧方式）が拾って再解析しないよう job_state は skipped（I3で扱いを決める）
    status: "pending",
    job_state: "skipped",
    kind: "new",
    reasons: ["Muse取込（受付のみ）"],
  };
  const ins = await t(db, "collection_candidates").insert(row).select("id").single();
  if (!ins.error) return (ins.data as { id: string }).id;
  if (ins.error.code === "23505") return find(key); // 同時受付で先に作られた
  return null;
}

interface StoredProposal { fields: Record<string, { value?: string; basis?: string }> | null; apply_unit: string | null }
/** 提案の対象を表す正規化済みの文字列（店舗・商品・応募単位・選択可能店舗。観測された値だけ） */
const nzt = (x: string): string => x.normalize("NFKC").replace(/[\s\u3000]+/g, "").toLowerCase();
const targetOf = (fields: StoredProposal["fields"], unit: string | null): string =>
  [unit ?? "", ...["store", "chain", "product", "target_stores"].map((k) => { const f = fields?.[k]; return f && f.basis === "observed" && typeof f.value === "string" ? nzt(f.value) : ""; })].join("|");
export const sameTarget = (stored: StoredProposal, i: ValidItem): boolean => targetOf(stored.fields, stored.apply_unit) === targetOf(i.fields as unknown as StoredProposal["fields"], i.applyUnit);
/** 対象が違うのに同じ提案キーになる提案の、別キー用の接尾（12桁）。対象から決まるため再送でも同じ */
export const targetHashOf = (i: ValidItem): string => createHash("sha256").update(targetOf(i.fields as unknown as StoredProposal["fields"], i.applyUnit)).digest("hex").slice(0, 12);

interface ItemResult { status: "accepted" | "unchanged" | "superseded" | Rej; route: Route | null; apps?: ApplicationCounts & { pending: boolean } | null }

/** 振り分けの失敗は提案の受付結果に影響させない（保留として扱い、次の再送で再試行できる） */
const safeRoute = async (...a: Parameters<typeof routeItem>): Promise<Route | null> => {
  try {
    return await routeItem(...a);
  } catch {
    return "held";
  }
};

/** 応募状況の反映の失敗は受付結果に影響させない（次の再送で再試行できる） */
const safeApply = async (...a: Parameters<typeof applyForItem>): Promise<ItemResult["apps"]> => {
  try {
    return await applyForItem(...a);
  } catch {
    return { ...emptyApplicationCounts(), conflict: 1, pending: false };
  }
};

async function processItem(ctx: RouteContext, i: ValidItem): Promise<ItemResult> {
  const { db, householdId, now } = ctx;
  const candidateId = await resolveCandidate(db, householdId, i);
  if (!candidateId) return { status: "candidate_failed", route: null };
  const hash = inputHashOf(i);
  // 同じ候補（同じURL/投稿）・同じ item_no でも、対象（店舗・商品・応募単位）が違う提案は別の応募機会。同じキーに束ねて版で上書きしない
  const readCur = async (k: string) => await t(db, "registration_proposals").select("id,version,input_hash,fields,apply_unit").eq("household_id", householdId).eq("proposal_key", k).is("superseded_at", null).limit(1).maybeSingle();
  let key = proposalKeyOf(candidateId, i);
  let cur = await readCur(key);
  if (cur.error) return { status: "storage_failed", route: null };
  if (cur.data && !sameTarget(cur.data as StoredProposal, i)) {
    key = `${key.slice(0, 12)}${targetHashOf(i)}`;
    cur = await readCur(key);
    if (cur.error) return { status: "storage_failed", route: null };
  }
  const c = cur.data as { id: string; version: number; input_hash: string } | null;
  const urls = [...new Set([...(i.sourceUrl ? [i.sourceUrl] : []), ...i.sourceUrls])].slice(0, 5);
  const urlStatus: UrlStatus = urls.length ? "url_from_item" : "url_missing";
  // I3: クライアント申告（decision）だけでは本登録しない。サーバーが根拠・一次情報・日時の整合を再検証する
  const assessment = assessItem(i, urlStatus, now);
  if (c && c.input_hash === hash) {
    const ref = { candidateId, key, proposalId: c.id, version: c.version };
    const route = await safeRoute(ctx, i, assessment, ref);
    return { status: "unchanged", route, apps: await safeApply(ctx, i, ref) };
  }
  const row = {
    household_id: householdId,
    candidate_id: candidateId,
    proposal_key: key,
    version: (c?.version ?? 0) + 1,
    input_hash: hash,
    post_id: i.xPostId,
    item_no: i.itemNo,
    item_label: i.itemLabel,
    url_status: urlStatus,
    source_urls: urls,
    decision: i.decision,
    verified: assessment.verified, // I3: サーバーの再検証の結果（クライアントの申告ではない）
    held_reasons: mergeHeldReasons(assessment.reasons, i.heldReasons),
    end_reason: i.endReason,
    fields: i.fields,
    apply_unit: i.applyUnit,
    apply_unit_basis: i.applyUnitBasis,
    unknowns: i.unknowns,
    mode: "real",
    model_id: "muse",
    prompt_version: "muse-i2",
    fetched_at: i.fetchedAt,
  };
  const rp = await db.rpc("registration_proposal_replace" as never, { p_old: c?.id ?? null, p_row: row } as never);
  if ((rp as { error: unknown }).error) return { status: "storage_failed", route: null };
  const newId = (rp as { data: string | null }).data;
  if (!newId) return { status: "storage_failed", route: null };
  const ref = { candidateId, key, proposalId: newId, version: row.version };
  const route = await safeRoute(ctx, i, assessment, ref);
  return { status: c ? "superseded" : "accepted", route, apps: await safeApply(ctx, i, ref) };
}


const countSince = async (db: Db, householdId: string, tokenId: string, since: Date): Promise<number> => {
  const r = await t(db, "muse_intake_batches").select("id", { count: "exact", head: true }).eq("household_id", householdId).eq("result_summary->>token_id", tokenId).gte("created_at", since.toISOString());
  return (r.count as number | null) ?? 0;
};

export async function processBatch(db: Db, a: { householdId: string; tokenId: string; body: unknown; now: Date }): Promise<BatchOutcome> {
  const started = Date.now();
  const env = validateEnvelope(a.body);
  if (!env.ok) return { kind: "error", status: 400, code: "validation_failed", message: env.message };
  const reqHash = requestHashOf(a.body);

  // 冪等性（第1層）: 同じキー＋同じ内容は前回結果、違う内容は409
  const readBatch = async () => (await t(db, "muse_intake_batches").select("batch_id,request_hash,result_summary").eq("household_id", a.householdId).eq("idempotency_key", env.idempotencyKey).limit(1).maybeSingle()).data as { batch_id: string; request_hash: string; result_summary: Summary } | null;
  const replay = (prev: NonNullable<Awaited<ReturnType<typeof readBatch>>>): BatchOutcome =>
    prev.request_hash === reqHash
      ? { kind: "ok", replayed: true, batchId: prev.batch_id, summary: pickSummary(prev.result_summary) }
      : { kind: "error", status: 409, code: "idempotency_conflict", message: "同じ idempotency_key で内容の異なる要求です" };
  const prev = await readBatch();
  if (prev) return replay(prev);

  // レート制限（トークンごと。muse_intake_batches の集計）
  if ((await countSince(db, a.householdId, a.tokenId, new Date(a.now.getTime() - 60_000))) >= RATE_PER_MINUTE) return { kind: "error", status: 429, code: "rate_limited", message: "1分あたりの受付回数の上限です", retryAfter: 60 };
  if ((await countSince(db, a.householdId, a.tokenId, new Date(a.now.getTime() - 86_400_000))) >= RATE_PER_DAY) return { kind: "error", status: 429, code: "rate_limited", message: "1日あたりの受付回数の上限です", retryAfter: 3600 };

  const ctx = new RouteContext(db, a.householdId, a.now);
  const summary: Summary = { accepted: 0, unchanged: 0, superseded: 0, rejected: [], registration: emptyRegistration(), applications: { ...emptyApplicationCounts(), pending: 0 } };
  for (let idx = 0; idx < env.items.length; idx++) {
    const v = validateItem(env.items[idx]);
    if (!v.ok) {
      summary.rejected.push({ index: idx, reason: v.reason });
      continue;
    }
    let r: ItemResult;
    try {
      r = await processItem(ctx, v.item);
    } catch {
      r = { status: "storage_failed", route: null };
    }
    if (r.status === "accepted" || r.status === "unchanged" || r.status === "superseded") {
      summary[r.status]++;
      if (r.route) summary.registration[r.route]++;
      if (r.apps) {
        summary.applications.applied += r.apps.applied;
        summary.applications.unchanged += r.apps.unchanged;
        summary.applications.conflict += r.apps.conflict;
        if (r.apps.pending) summary.applications.pending++;
      }
    } else summary.rejected.push({ index: idx, reason: r.status });
  }

  const ins = await t(db, "muse_intake_batches").insert({
    household_id: a.householdId,
    batch_id: env.batchId,
    idempotency_key: env.idempotencyKey,
    request_hash: reqHash,
    result_summary: { ...summary, token_id: a.tokenId, duration_ms: Date.now() - started },
  });
  if (ins.error) {
    // 同時の同一キー要求に先を越された: 先の結果を返す（提案側は input_hash で冪等）
    const again = ins.error.code === "23505" ? await readBatch() : null;
    if (again) return replay(again);
    return { kind: "error", status: 500, code: "server_error", message: "受付結果を保存できませんでした" };
  }
  // 監査: batch_id・件数内訳・所要時間のみ（提案本文・URLは出さない）
  console.info(JSON.stringify({ event: "muse_intake", batch_id: env.batchId.slice(0, 100), accepted: summary.accepted, unchanged: summary.unchanged, superseded: summary.superseded, rejected: summary.rejected.length, registered: summary.registration.registered, provisional: summary.registration.provisional, held: summary.registration.held, skipped: summary.registration.skipped, app_applied: summary.applications.applied, app_conflict: summary.applications.conflict, app_pending: summary.applications.pending, ms: Date.now() - started }));
  return { kind: "ok", replayed: false, batchId: env.batchId, summary };
}

/** 保存した要約から、応答に出す件数内訳だけを取り出す（token_id 等は出さない） */
export const pickSummary = (s: Partial<Summary> | null | undefined): Summary => ({ accepted: s?.accepted ?? 0, unchanged: s?.unchanged ?? 0, superseded: s?.superseded ?? 0, rejected: s?.rejected ?? [], registration: { ...emptyRegistration(), ...(s?.registration ?? {}) }, applications: { ...emptyApplicationCounts(), pending: 0, ...(s?.applications ?? {}) } });

/** 受付結果の照会（読み取りは1行のみ） */
export async function batchStatus(db: Db, householdId: string, batchId: string): Promise<Summary & { batch_id: string; received_at: string } | null> {
  const { data } = await t(db, "muse_intake_batches").select("batch_id,created_at,result_summary").eq("household_id", householdId).eq("batch_id", batchId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const d = data as { batch_id: string; created_at: string; result_summary: Summary };
  return { batch_id: d.batch_id, received_at: d.created_at, ...pickSummary(d.result_summary) };
}
