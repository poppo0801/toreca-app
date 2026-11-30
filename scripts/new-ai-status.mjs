// 新方式の稼働の確認（読み取りだけ）。npm run prod -- scripts/new-ai-status.mjs [--since=ISO] --yes-production
// 切替の後の: 新方式による登録・結び付け・除外（候補の draft.autoApply）、旧方式の登録が無いこと、新方式のジョブ・費用。原文・個人情報は出さない
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("new-ai-status.mjs");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hid = (await db.from("households").select("id")).data[0].id;
const since = process.argv.find((a) => a.startsWith("--since="))?.slice(8) ?? new Date(Date.now() - 24 * 3600e3).toISOString();
const jst = (t) => new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
const cs = (await db.from("collection_settings").select("judgment_engine,auto_register").eq("household_id", hid).single()).data;
console.log(`判断の主体: ${cs.judgment_engine === "case" ? "新方式" : cs.judgment_engine}／自動登録: ${cs.auto_register ? "ON" : "OFF"}／集計の起点: ${jst(since)} JST`);
const cands = ((await db.from("collection_candidates").select("id,status,job_state,reasons,draft").eq("household_id", hid).not("draft->autoApplyCheck", "is", null).limit(1000)).data ?? []);
const auto = cands.filter((c) => c.draft?.autoApply && Object.keys(c.draft.autoApply).length);
const acts = auto.flatMap((c) => Object.values(c.draft.autoApply).filter((s) => s.at >= since).map((s) => ({ c: c.id.slice(0, 8), ...s })));
const n = (a) => acts.filter((x) => x.action === a).length;
console.log(`新方式の確定: 登録 ${n("created")}・結び付け ${n("linked")}・除外 ${n("excluded")}（候補 ${auto.length}件）`);
for (const x of acts.slice(0, 20)) console.log(`  ${x.action} 候補${x.c}${x.lotteryId ? ` → 抽選${x.lotteryId.slice(0, 8)}` : ""}${x.reason ? `（${String(x.reason).slice(0, 40)}）` : ""} ${jst(x.at)}`);
const held = cands.filter((c) => c.status === "pending" && c.draft?.autoApplyCheck);
console.log(`新方式で評価済み・候補に残したもの: ${held.length}件`);
for (const c of held.slice(0, 10)) console.log(`  候補${c.id.slice(0, 8)}: ${(c.reasons?.[0] ?? "").slice(0, 90)}`);
const lots = ((await db.from("lotteries").select("id,registration_path,source_kind,created_at").eq("household_id", hid).gte("created_at", since)).data ?? []);
const byNew = new Set(acts.filter((x) => x.action === "created").map((x) => x.lotteryId));
console.log(`この間に作られた抽選: ${lots.length}件（新方式 ${lots.filter((l) => byNew.has(l.id)).length}・それ以外 ${lots.filter((l) => !byNew.has(l.id)).map((l) => `${l.id.slice(0, 8)}:${l.registration_path ?? "-"}`).join(" ") || "なし"}）`);
const legacyAuto = cands.filter((c) => (c.reasons ?? []).some((r) => /自動登録しました|再評価で自動登録|統合しました/.test(r)));
console.log(`旧方式の自動の確定（理由の文言）: ${legacyAuto.length}件`);
const jobs = ((await db.from("shadow_jobs").select("status,last_error").eq("household_id", hid).gte("updated_at", since)).data ?? []);
const js = {};
for (const j of jobs) js[`${j.status}${j.last_error ? ":" + j.last_error : ""}`] = (js[`${j.status}${j.last_error ? ":" + j.last_error : ""}`] ?? 0) + 1;
console.log(`新方式のジョブ: ${JSON.stringify(js)}`);
const day = new Date(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) + "T00:00:00+09:00").toISOString();
const ss = (await db.from("shadow_settings").select("daily_budget_jpy,total_budget_jpy,total_since,valid_until").eq("household_id", hid).single()).data;
const sp = async (s) => Number((await db.rpc("shadow_spent", { p_household: hid, p_since: s })).data ?? 0);
console.log(`費用: 今日 ¥${(await sp(day)).toFixed(2)}／¥${ss.daily_budget_jpy}・起点から ¥${(await sp(since)).toFixed(2)}・通算 ¥${(await sp(ss.total_since ?? "1970-01-01")).toFixed(2)}／¥${ss.total_budget_jpy}・期限 ${jst(ss.valid_until)}`);
const pend = ((await db.from("collection_candidates").select("id", { count: "exact", head: true }).eq("household_id", hid).eq("status", "pending").eq("job_state", "review").or(`due_at.is.null,due_at.gte.${new Date().toISOString()}`)).count);
console.log(`確認待ちの候補（表示中）: ${pend}件`);
