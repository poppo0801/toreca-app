/**
 * I2: Muse取込の受付（バッチ処理）。**lotteries・applications・購入・通知には一切書かない**（自動本登録はI3）。
 * 書き込み先: collection_candidates（Muse由来候補の作成のみ）・registration_proposals（registration_proposal_replace 経由）・muse_intake_batches。
 * 読み取りは索引経由の点検索のみ（dedupe_key の unique、proposal_key の現行版 unique、(household_id, idempotency_key) の unique）。一覧走査をしない。
 */
import type { Db } from "@/lib/server/lottery-service";
import { dedupeKeyOf, inputHashOf, proposalKeyOf, requestHashOf, validateEnvelope, validateItem, type Reason, type ValidItem } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);

export const RATE_PER_MINUTE = 10;
export const RATE_PER_DAY = 200;

export type IntakeCode = "unauthorized" | "forbidden_scope" | "intake_disabled" | "validation_failed" | "idempotency_conflict" | "rate_limited" | "payload_too_large" | "not_found" | "server_error";
export interface Summary { accepted: number; unchanged: number; superseded: number; rejected: { index: number; reason: Reason | "storage_failed" | "candidate_failed" }[] }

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

async function processItem(db: Db, householdId: string, i: ValidItem): Promise<"accepted" | "unchanged" | "superseded" | Rej> {
  const candidateId = await resolveCandidate(db, householdId, i);
  if (!candidateId) return "candidate_failed";
  const key = proposalKeyOf(candidateId, i);
  const hash = inputHashOf(i);
  const cur = await t(db, "registration_proposals").select("id,version,input_hash").eq("household_id", householdId).eq("proposal_key", key).is("superseded_at", null).limit(1).maybeSingle();
  if (cur.error) return "storage_failed";
  const c = cur.data as { id: string; version: number; input_hash: string } | null;
  if (c && c.input_hash === hash) return "unchanged";
  const urls = [...new Set([...(i.sourceUrl ? [i.sourceUrl] : []), ...i.sourceUrls])].slice(0, 5);
  const row = {
    household_id: householdId,
    candidate_id: candidateId,
    proposal_key: key,
    version: (c?.version ?? 0) + 1,
    input_hash: hash,
    post_id: i.xPostId,
    item_no: i.itemNo,
    item_label: i.itemLabel,
    url_status: urls.length ? "url_from_item" : "url_missing",
    source_urls: urls,
    decision: i.decision,
    verified: false, // Museの判定は受け付けるだけ。検証・本登録はI3
    held_reasons: i.heldReasons,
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
  if ((rp as { error: unknown }).error) return "storage_failed";
  return c ? "superseded" : "accepted";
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

  const summary: Summary = { accepted: 0, unchanged: 0, superseded: 0, rejected: [] };
  for (let idx = 0; idx < env.items.length; idx++) {
    const v = validateItem(env.items[idx]);
    if (!v.ok) {
      summary.rejected.push({ index: idx, reason: v.reason });
      continue;
    }
    let r: Awaited<ReturnType<typeof processItem>>;
    try {
      r = await processItem(db, a.householdId, v.item);
    } catch {
      r = "storage_failed";
    }
    if (r === "accepted" || r === "unchanged" || r === "superseded") summary[r]++;
    else summary.rejected.push({ index: idx, reason: r });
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
  console.info(JSON.stringify({ event: "muse_intake", batch_id: env.batchId.slice(0, 100), accepted: summary.accepted, unchanged: summary.unchanged, superseded: summary.superseded, rejected: summary.rejected.length, ms: Date.now() - started }));
  return { kind: "ok", replayed: false, batchId: env.batchId, summary };
}

/** 保存した要約から、応答に出す件数内訳だけを取り出す（token_id 等は出さない） */
export const pickSummary = (s: Partial<Summary> | null | undefined): Summary => ({ accepted: s?.accepted ?? 0, unchanged: s?.unchanged ?? 0, superseded: s?.superseded ?? 0, rejected: s?.rejected ?? [] });

/** 受付結果の照会（読み取りは1行のみ） */
export async function batchStatus(db: Db, householdId: string, batchId: string): Promise<Summary & { batch_id: string; received_at: string } | null> {
  const { data } = await t(db, "muse_intake_batches").select("batch_id,created_at,result_summary").eq("household_id", householdId).eq("batch_id", batchId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const d = data as { batch_id: string; created_at: string; result_summary: Summary };
  return { batch_id: d.batch_id, received_at: d.created_at, ...pickSummary(d.result_summary) };
}
