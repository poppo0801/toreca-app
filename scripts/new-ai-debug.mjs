// 新方式の自動の確定の診断（読み取りだけ）。npm run prod -- scripts/new-ai-debug.mjs --since=ISO --yes-production
// 切替の後に完了したジョブの候補ごとに、登録案の版・判断・検証・照合の状態と、候補の状態を出す（原文・値は出さない）
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("new-ai-debug.mjs");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hid = (await db.from("households").select("id")).data[0].id;
const since = process.argv.find((a) => a.startsWith("--since="))?.slice(8) ?? new Date(Date.now() - 6 * 3600e3).toISOString();
const jobs = ((await db.from("shadow_jobs").select("candidate_id,status,last_error,skip_reason,updated_at").eq("household_id", hid).gte("updated_at", since)).data ?? []);
const jd = ((await db.from("shadow_judgments").select("candidate_id,status,cost_jpy,record,created_at").eq("household_id", hid).gte("created_at", since)).data ?? []);
for (const j of jd) console.log(`記録 候補${j.candidate_id.slice(0, 8)} ${j.status} ¥${j.cost_jpy} decisions=${JSON.stringify(j.record?.decisions ?? {})} pending=${JSON.stringify(j.record?.pendingItems ?? [])} reason=${j.record?.reason ?? ""}`);
const ids = [...new Set([...jobs.filter((j) => j.status === "done").map((j) => j.candidate_id), ...jd.map((j) => j.candidate_id)])];
for (const id of ids) {
  const c = (await db.from("collection_candidates").select("status,job_state,lottery_id,draft,reasons").eq("id", id).single()).data;
  const ps = ((await db.from("registration_proposals").select("item_no,version,decision,verified,end_reason,held_reasons,prompt_version,fields,judged_at,superseded_at").eq("household_id", hid).eq("candidate_id", id).eq("mode", "real").is("superseded_at", null)).data ?? []);
  console.log(`候補${id.slice(0, 8)}: ${c.status}/${c.job_state} lottery=${c.lottery_id ? "あり" : "なし"} autoApply=${c.draft?.autoApply ? Object.keys(c.draft.autoApply).length : "-"} check=${c.draft?.autoApplyCheck ? "あり" : "-"} 理由=${(c.reasons?.[0] ?? "").slice(0, 60)}`);
  for (const p of ps) {
    const id2 = p.fields?._identity?.identity;
    console.log(`  項目${p.item_no} v${p.version} ${p.prompt_version} ${p.decision} 検証=${p.verified} 終了=${p.end_reason ?? "-"} 保留=${(p.held_reasons ?? []).slice(0, 3).join(",")} 照合=${id2 ? `${id2.relation}${id2.pending ? `(未了:${id2.pending})` : ""}${id2.verified ? "・検証済み" : ""}` : "なし"}`);
  }
}
