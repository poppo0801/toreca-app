// 新方式の本格始動（PHASE_3_NEW_AI_LAUNCH）の切替・停止・復帰。既定は確認だけ（書き込みなし）。
//   npm run prod -- scripts/new-ai-launch.mjs [--execute | --pause | --resume | --legacy] --yes-production
//   --execute : 判断の主体を新方式（collection_settings.judgment_engine='case'）、自動登録 ON、判断の構成を Haiku の1段（shadow_settings.judge_mode='single'・judge_model=null）。
//               表示中の確認待ち候補（受付終了でないもの）で、新方式の評価が無い・古い版・未完了のものを、新方式の待ち行列に入れ直す。
//   --pause   : 自動登録だけ OFF（新方式の評価は続き、結果は候補に残る。旧方式は復活しない）
//   --resume  : 自動登録を ON に戻す（判断の主体が新方式のときだけ）
//   --legacy  : 判断の主体を旧方式に戻す（自動登録は OFF のまま。旧方式の自動登録を戻すのは設定画面での利用者の明示操作）
// 変更前の値は eval/live/launch-log.local.json に追記する（復元用）。
import { register } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("new-ai-launch.mjs");
register("./lib/ts-alias-loader.mjs", import.meta.url);
const arg = (n) => process.argv.includes(`--${n}`);
const MODE = arg("execute") ? "execute" : arg("pause") ? "pause" : arg("resume") ? "resume" : arg("legacy") ? "legacy" : arg("extend") ? "extend" : "check";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hh = (await db.from("households").select("id")).data ?? [];
if (hh.length !== 1) throw new Error("世帯がちょうど1つではありません");
const hid = hh[0].id;
const { PROPOSAL_PROMPT_VERSION } = await import("../src/lib/judgment/xsource/proposal.ts");
const { shadowJobHash } = await import("../src/lib/collector/shadow-hash.ts");
const { evidenceFromLastGood } = await import("../src/lib/collector/evidence.ts");

const cs = (await db.from("collection_settings").select("judgment_engine,auto_register,worker_enabled,schedule_enabled").eq("household_id", hid).single()).data;
const ss = (await db.from("shadow_settings").select("enabled,enqueue_enabled,daily_budget_jpy,per_case_cap_jpy,total_budget_jpy,total_since,valid_until,judge_mode,judge_model").eq("household_id", hid).single()).data;
const jstDay = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const spent = async (since) => Number((await db.rpc("shadow_spent", { p_household: hid, p_since: since })).data ?? 0);
const today = await spent(new Date(`${jstDay}T00:00:00+09:00`).toISOString());
const total = await spent(ss.total_since ?? "1970-01-01T00:00:00Z");
console.log(`判断の主体: ${cs.judgment_engine === "case" ? "新方式" : cs.judgment_engine}／自動登録: ${cs.auto_register ? "ON" : "OFF"}／収集: 定期${cs.schedule_enabled ? "ON" : "OFF"}・解析${cs.worker_enabled ? "ON" : "OFF"}`);
console.log(`新方式の実行: ${ss.enabled ? "有効" : "停止"}・投入${ss.enqueue_enabled ? "有効" : "停止"}／構成: ${ss.judge_mode ?? "single"}${ss.judge_model ? `+${ss.judge_model}` : ""}`);
console.log(`予算: 今日 ¥${today.toFixed(2)}／¥${ss.daily_budget_jpy}・通算 ¥${total.toFixed(2)}／¥${ss.total_budget_jpy}・1候補 ¥${ss.per_case_cap_jpy}・期限 ${ss.valid_until ? new Date(new Date(ss.valid_until).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "なし"}`);

// 表示中の確認待ち候補（抽選候補の画面と同じ: 確認待ちで受付終了でないもの）
const nowIso = new Date().toISOString();
const pend = ((await db.from("collection_candidates").select("id,due_at,last_good,lottery_id").eq("household_id", hid).eq("status", "pending").eq("job_state", "review").limit(1000)).data ?? []).filter((c) => !c.due_at || c.due_at >= nowIso);
const props = ((await db.from("registration_proposals").select("candidate_id,prompt_version,decision,verified,end_reason,held_reasons,fields").eq("household_id", hid).eq("mode", "real").is("superseded_at", null).in("candidate_id", pend.map((c) => c.id))).data ?? []);
const INTERRUPTED = new Set(["limit_time", "limit_cost", "limit_calls", "agent_failed"]);
const bad = (r) => r.prompt_version !== PROPOSAL_PROMPT_VERSION || r.decision === "none" || (r.held_reasons ?? []).some((x) => x.startsWith("budget_") || x === "judge_failed") || (INTERRUPTED.has(r.end_reason ?? "") && !(r.verified && (r.decision === "register" || r.decision === "exclude")));
const needs = pend.filter((c) => { const rs = props.filter((p) => p.candidate_id === c.id); return !rs.length || rs.some(bad); });
const jobs = ((await db.from("shadow_jobs").select("id,candidate_id,status,updated_at").eq("household_id", hid).in("candidate_id", needs.map((c) => c.id)).order("updated_at", { ascending: false })).data ?? []);
const queued = needs.filter((c) => jobs.some((j) => j.candidate_id === c.id && (j.status === "queued" || j.status === "leased")));
console.log(`確認待ちの候補（表示中）: ${pend.length}件／新方式の評価が済んでいる: ${pend.length - needs.length}件／評価が要る: ${needs.length}件（すでに待ち行列: ${queued.length}件）`);

const log = existsSync("eval/live/launch-log.local.json") ? JSON.parse(readFileSync("eval/live/launch-log.local.json", "utf8")) : [];
const entry = { at: nowIso, mode: MODE, before: { collection: cs, shadow: { judge_mode: ss.judge_mode, judge_model: ss.judge_model } }, requeued: [] };
const upd = async (table, patch) => {
  const r = await db.from(table).update(patch).eq("household_id", hid);
  if (r.error) throw new Error(`${table} の更新に失敗: ${r.error.message}`);
};
if (MODE === "execute") {
  await upd("collection_settings", { judgment_engine: "case", auto_register: true });
  await upd("shadow_settings", { judge_mode: "single", judge_model: null });
  for (const c of needs) {
    if (queued.some((q) => q.id === c.id)) continue;
    const last = jobs.find((j) => j.candidate_id === c.id);
    if (last) {
      const r = await db.from("shadow_jobs").update({ status: "queued", attempts: 0, next_run_at: nowIso, locked_by: null, lease_until: null, last_error: "launch_requeue", updated_at: nowIso }).eq("id", last.id).neq("status", "leased");
      if (!r.error) entry.requeued.push(c.id);
    } else {
      const h = shadowJobHash(evidenceFromLastGood(c.last_good));
      if (h && (await db.rpc("shadow_enqueue", { p_household: hid, p_candidate: c.id, p_hash: h })).data === true) entry.requeued.push(c.id);
    }
  }
  console.log(`切替: 判断の主体＝新方式・自動登録 ON・構成＝Haiku の1段。待ち行列に入れ直した候補: ${entry.requeued.length}件`);
} else if (MODE === "pause") {
  await upd("collection_settings", { auto_register: false });
  console.log("停止: 自動登録 OFF（新方式の評価は続き、結果は候補に残る）");
} else if (MODE === "resume") {
  if (cs.judgment_engine !== "case") throw new Error("判断の主体が新方式ではないため再開しません");
  await upd("collection_settings", { auto_register: true });
  console.log("再開: 自動登録 ON（新方式）");
} else if (MODE === "legacy") {
  await upd("collection_settings", { judgment_engine: "legacy", auto_register: false });
  console.log("復帰: 判断の主体＝旧方式（自動登録は OFF のまま。旧方式の自動登録を戻すのは設定画面での明示操作）");
} else if (MODE === "extend") {
  // 予算の継続（利用者の承認 2026-12-01: 12/31 まで・日次¥200・1候補¥25・通算 +¥5,600）。値は引数で明示する
  const until = process.argv.find((a) => a.startsWith("--until="))?.slice(8);
  const totalJpy = Number(process.argv.find((a) => a.startsWith("--total="))?.slice(8));
  const monthlyJpy = Number(process.argv.find((a) => a.startsWith("--monthly="))?.slice(10));
  if (!until || !(totalJpy > 0)) throw new Error("--until= と --total= が必要です");
  const before = (await db.from("shadow_settings").select("valid_until,total_budget_jpy,monthly_budget_jpy,daily_budget_jpy,per_case_cap_jpy").eq("household_id", hid).single()).data;
  entry.before.budget = before;
  await upd("shadow_settings", { valid_until: new Date(until).toISOString(), total_budget_jpy: totalJpy, ...(monthlyJpy > 0 ? { monthly_budget_jpy: monthlyJpy } : {}) });
  console.log(`予算: 期限 ${until}・通算 ¥${before.total_budget_jpy} → ¥${totalJpy}${monthlyJpy > 0 ? `・月次 ¥${before.monthly_budget_jpy} → ¥${monthlyJpy}` : `・月次 ¥${before.monthly_budget_jpy}（変更なし）`}・日次 ¥${before.daily_budget_jpy}・1候補 ¥${before.per_case_cap_jpy}`);
} else console.log("確認だけ（書き込みなし）");
if (MODE !== "check") writeFileSync("eval/live/launch-log.local.json", JSON.stringify([...log, entry], null, 1));
