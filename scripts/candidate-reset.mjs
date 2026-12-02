// 抽選候補の一括整理（2026-12-02 利用者の承認: 現在の抽選候補をすべてクリア）。既定は確認だけ（書き込みなし）。
//   npm run prod -- scripts/candidate-reset.mjs [--execute | --restore] --yes-production
//   対象: 抽選候補の一覧・件数に出る候補（確認待ち job_state=review で自動登録済み以外）と、状態が pending の全ての候補（旧方式の解析待ち・再試行待ちを含む）。
//   --execute : 候補を「除外（一括整理）」にし、変更前の状態を候補の draft.bulkReset に保存する（行は削除しない＝復元できる）。
//               対応する新方式の待ちのジョブ（queued・leased）は skipped（理由 bulk_reset）にする。抽選・応募・当選・購入・辞退の記録には触れない。
//   --restore : draft.bulkReset が残っていて、まだ除外のままの候補を変更前の状態に戻し、bulk_reset で閉じたジョブを待ちに戻す。
//   再収集の防止: X投稿は同じ投稿IDの候補があるので再登録されない。一覧の項目は、締切が変わったとき（有意な更新）だけ再解析される（run.ts）。
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("candidate-reset.mjs");
const arg = (n) => process.argv.includes(`--${n}`);
const MODE = arg("execute") ? "execute" : arg("restore") ? "restore" : "check";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hh = (await db.from("households").select("id")).data ?? [];
if (hh.length !== 1) throw new Error("世帯がちょうど1つではありません");
const hid = hh[0].id;
const nowIso = new Date().toISOString();
const REASON = "利用者の指示で一括整理しました（2026-12-02・新方式の単独運用の開始。元に戻せます）";

async function all(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const tally = (a) => a.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
const cols = "id,status,job_state,reasons,draft,due_at,next_run_at,lottery_id,resolved_at,completed_at";

if (MODE === "restore") {
  const rows = (await all(() => db.from("collection_candidates").select(cols).eq("household_id", hid).eq("status", "excluded").not("draft->bulkReset", "is", null))).filter((c) => c.draft?.bulkReset?.prev);
  console.log(`復元の対象: ${rows.length}件`);
  let ok = 0;
  for (const c of rows) {
    const p = c.draft.bulkReset.prev;
    const { bulkReset: _b, ...rest } = c.draft;
    const r = await db.from("collection_candidates").update({ status: p.status, job_state: p.job_state, reasons: p.reasons ?? [], resolved_at: p.resolved_at ?? null, completed_at: p.completed_at ?? null, next_run_at: p.next_run_at ?? null, draft: Object.keys(rest).length ? rest : null }).eq("id", c.id).eq("status", "excluded");
    if (!r.error) ok++;
  }
  const jr = await db.from("shadow_jobs").update({ status: "queued", skip_reason: null, next_run_at: nowIso, updated_at: nowIso }).eq("household_id", hid).eq("status", "skipped").eq("skip_reason", "bulk_reset").select("id");
  console.log(`候補を戻した: ${ok}件・ジョブを待ちに戻した: ${jr.data?.length ?? 0}件`);
  process.exit(0);
}

const pending = await all(() => db.from("collection_candidates").select(cols).eq("household_id", hid).eq("status", "pending"));
const review = await all(() => db.from("collection_candidates").select(cols).eq("household_id", hid).eq("job_state", "review").neq("status", "auto_registered").neq("status", "pending"));
const targets = [...new Map([...pending, ...review].map((c) => [c.id, c])).values()];
const ids = targets.map((c) => c.id);
const jobs = [];
for (let i = 0; i < ids.length; i += 100) jobs.push(...(((await db.from("shadow_jobs").select("id,status").eq("household_id", hid).in("candidate_id", ids.slice(i, i + 100)).in("status", ["queued", "leased"])).data) ?? []));
console.log(`対象の候補: ${targets.length}件（状態/処理: ${JSON.stringify(tally(targets.map((c) => `${c.status}/${c.job_state}`)))}）・抽選に結び付いた候補 ${targets.filter((c) => c.lottery_id).length}件（抽選は変更しない）`);
console.log(`止める新方式のジョブ: ${jobs.length}件（${JSON.stringify(tally(jobs.map((j) => j.status)))}）`);
if (MODE !== "execute") {
  console.log("確認だけです（書き込みなし）。実行は --execute");
  process.exit(0);
}
let ok = 0, fail = 0;
for (const c of targets) {
  const prev = { status: c.status, job_state: c.job_state, reasons: c.reasons ?? [], resolved_at: c.resolved_at, completed_at: c.completed_at, next_run_at: c.next_run_at };
  const r = await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", reasons: [REASON], resolved_at: nowIso, completed_at: nowIso, next_run_at: null, lease_until: null, locked_by: null, draft: { ...(c.draft ?? {}), bulkReset: { at: nowIso, prev } } }).eq("id", c.id).eq("status", c.status).eq("job_state", c.job_state);
  r.error ? fail++ : ok++;
}
let closed = 0;
for (let i = 0; i < jobs.length; i += 100) {
  const r = await db.from("shadow_jobs").update({ status: "skipped", skip_reason: "bulk_reset", locked_by: null, lease_until: null, updated_at: nowIso }).in("id", jobs.slice(i, i + 100).map((j) => j.id)).in("status", ["queued", "leased"]).select("id");
  closed += r.data?.length ?? 0;
}
console.log(`整理した候補: ${ok}件（失敗 ${fail}件）・止めたジョブ: ${closed}件`);
const left = (await db.from("collection_candidates").select("id", { count: "exact", head: true }).eq("household_id", hid).eq("job_state", "review").neq("status", "auto_registered")).count;
console.log(`整理の後の確認待ちの候補: ${left}件`);
