// 新方式の候補ごとの結果（読み取りだけ）。npm run prod -- scripts/new-ai-candidates.mjs [--since=ISO] --yes-production
// 起点以降に更新された候補と、確認待ちの候補について、状態・確定の記録・最終判断・待ちのジョブ・費用を出す。原文・URL全体・個人情報は出さない。
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("new-ai-candidates.mjs");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const since = process.argv.find((a) => a.startsWith("--since="))?.slice(8) ?? new Date(Date.now() - 3 * 3600e3).toISOString();
const hid = (await db.from("households").select("id")).data[0].id;
const get = async (t, cols, f) => {
  const { data, error } = await f(db.from(t).select(cols).eq("household_id", hid)).limit(1000);
  if (error) throw new Error(`${t}: ${error.message}`);
  return data;
};
const jd = await get("shadow_judgments", "candidate_id,cost_jpy,record,created_at", (q) => q.gte("created_at", since));
const pend = await get("collection_candidates", "id", (q) => q.eq("status", "pending").eq("job_state", "review"));
const ids = [...new Set([...jd.map((j) => j.candidate_id), ...pend.map((p) => p.id)])].filter(Boolean);
const cands = [];
for (let i = 0; i < ids.length; i += 50) cands.push(...(await get("collection_candidates", "id,title,status,job_state,reasons,draft,lottery_id,created_at", (q) => q.in("id", ids.slice(i, i + 50)))));
const jobs = ids.length ? await get("shadow_jobs", "candidate_id,status,skip_reason,last_error,next_run_at,updated_at", (q) => q.in("candidate_id", ids.slice(0, 200))) : [];
console.log(`起点 ${since}・実行 ${jd.length}回・費用 ¥${jd.reduce((a, j) => a + Number(j.cost_jpy ?? 0), 0).toFixed(2)}・確認待ち ${pend.length}件`);
for (const c of cands) {
  const mine = jd.filter((j) => j.candidate_id === c.id);
  console.log(`\n${c.id.slice(0, 8)} ${c.status}/${c.job_state} 費用¥${mine.reduce((a, j) => a + Number(j.cost_jpy ?? 0), 0).toFixed(2)} 抽選=${c.lottery_id?.slice(0, 8) ?? "-"} ${(c.title ?? "").slice(0, 36)}`);
  console.log(`  実行: ${mine.map((j) => `${j.record?.kind ?? "?"}:${j.record?.scope ?? j.record?.effort ?? j.record?.action ?? ""}`).join(" ") || "-"}｜理由: ${(c.reasons ?? []).slice(0, 2).join("／").slice(0, 160)}`);
  for (const [k, p] of Object.entries(c.draft?.finalPlans ?? {})) console.log(`  最終判断 ${k.slice(0, 6)}: ${p.plan?.action} ${p.plan?.chain?.name ?? ""}｜${p.plan?.storeMode}｜${(p.plan?.stores ?? []).map((s) => s.name).join("、")}｜${(p.plan?.products ?? []).map((x) => x.name).join("、")}｜変更=${(p.plan?.changes ?? []).map((x) => `${x.field}=${x.value}`).join(",").slice(0, 160)}｜${(p.plan?.reason ?? "").slice(0, 160)}${p.plan?.missing ? `｜不足: ${p.plan.missing}` : ""}${p.issues?.length ? `｜不整合: ${p.issues.join("／")}` : ""}`);
  for (const [k, s] of Object.entries(c.draft?.autoApply ?? {})) console.log(`  確定 ${k.slice(0, 6)}: ${s.action} 抽選=${(s.lotteryIds ?? [s.lotteryId]).filter(Boolean).map((x) => x.slice(0, 8)).join(",")} ${s.reason ?? ""}`);
  for (const j of jobs.filter((x) => x.candidate_id === c.id)) console.log(`  ジョブ ${j.status} ${j.skip_reason ?? ""} ${j.last_error ?? ""} 次=${j.next_run_at?.slice(5, 16)} 更新=${j.updated_at?.slice(5, 16)}`);
}
