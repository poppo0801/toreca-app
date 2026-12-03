// 新方式の運用の集計（読み取りだけ）。npm run prod -- scripts/new-ai-ops-report.mjs [--since=ISO] [--detail] --yes-production
// 既存の記録（候補・新方式のジョブと実行台帳・登録案・旧方式のAIの利用記録・日別統計）だけから、
// 候補の状態・増加と処理・判定別の費用・情報取得から確定までの時間・旧方式/新方式の費用を出す。原文・個人情報・URL全体は出さない。
// 専用の評価画面・評価データは作らない（2026-12-02 利用者の指示: 既存のログを活用する）。
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("new-ai-ops-report.mjs");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hid = (await db.from("households").select("id")).data[0].id;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const since = arg("since") ?? new Date(Date.now() - 3 * 86400e3).toISOString();
const detail = process.argv.includes("--detail");
const jstDay = (t) => new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const jst = (t) => new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
const yen = (n) => `¥${(Math.round(n * 100) / 100).toFixed(2)}`;
const tally = (arr) => arr.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
const PRICES = { "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10], "claude-opus-5-5": [4, 20] };

async function all(table, cols, build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(cols).eq("household_id", hid);
    q = build ? build(q) : q;
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

console.log(`集計の起点: ${jst(since)} JST（${since}）`);
const st = (await db.from("collection_settings").select("judgment_engine,auto_register,legacy_ai").eq("household_id", hid).maybeSingle()).data
  ?? (await db.from("collection_settings").select("judgment_engine,auto_register").eq("household_id", hid).maybeSingle()).data;
console.log(`判断の主体: ${st?.judgment_engine}・自動登録: ${st?.auto_register ? "ON" : "OFF"}${st && "legacy_ai" in st ? `・旧方式のAI: ${st.legacy_ai ? "ON" : "OFF"}` : ""}`);

// ---- A. 候補の状態
const cands = await all("collection_candidates", "id,status,job_state,created_at,resolved_at,completed_at,kind,dedupe_key,reasons,draft,lottery_id,due_at");
const ck = (c) => `${c.status}/${c.job_state}`;
console.log(`\n[A] 候補の総数 ${cands.length}件（状態/処理: ${JSON.stringify(tally(cands.map(ck)))}）`);
const review = cands.filter((c) => c.status === "pending" && c.job_state === "review");
const evaluated = (c) => !!c.draft?.autoApplyCheck;
const legacyQueue = cands.filter((c) => ["pending", "retry", "processing"].includes(c.job_state));
console.log(`  確認待ち（一覧に出る）: ${review.length}件 = 新方式で評価済み・保留 ${review.filter(evaluated).length} ＋ 新方式で未評価 ${review.filter((c) => !evaluated(c)).length}`);
console.log(`  旧方式の解析待ち（収集の待ち行列）: ${legacyQueue.length}件 ${JSON.stringify(tally(legacyQueue.map(ck)))}`);
const bulk = cands.filter((c) => c.draft?.bulkReset);
if (bulk.length) console.log(`  一括整理で外した候補: ${bulk.length}件`);

// ---- B. 増加と処理（日別）
const days = {};
const d = (k) => (days[k] ??= { created: 0, resolved: 0, created_x: 0, created_web: 0, auto: {} });
for (const c of cands) {
  if (c.created_at >= since) {
    const r = d(jstDay(c.created_at));
    r.created++;
    c.dedupe_key.startsWith("x:") ? r.created_x++ : r.created_web++;
  }
  if (c.resolved_at && c.resolved_at >= since) d(jstDay(c.resolved_at)).resolved++;
  for (const s of Object.values(c.draft?.autoApply ?? {})) if (s?.at >= since) d(jstDay(s.at)).auto[s.action] = (d(jstDay(s.at)).auto[s.action] ?? 0) + 1;
}
console.log(`\n[B] 日別（日本時間）: 増加（X/Web）・処理済み・新方式の確定`);
for (const k of Object.keys(days).sort()) console.log(`  ${k}: 増加 ${days[k].created}（${days[k].created_x}/${days[k].created_web}）・処理済み ${days[k].resolved}・新方式 ${JSON.stringify(days[k].auto)}`);

// ---- C. 費用（旧方式・新方式）
const logs = await all("ai_extraction_logs", "created_at,model,input_tokens,output_tokens,status,kind,actor_kind", (q) => q.gte("created_at", since));
const legacyByDay = {};
for (const l of logs) {
  const p = PRICES[l.model] ?? null;
  const cost = p ? ((Number(l.input_tokens ?? 0) * p[0] + Number(l.output_tokens ?? 0) * p[1]) / 1e6) * 150 : 0;
  const r = (legacyByDay[jstDay(l.created_at)] ??= { calls: 0, cost: 0, system: 0 });
  r.calls++;
  r.cost += cost;
  if (l.actor_kind === "system") r.system++;
}
const stats = await all("collection_daily_stats", "day,ai_calls,cost_jpy", (q) => q.gte("day", jstDay(since)));
const jd = await all("shadow_judgments", "candidate_id,job_id,cost_jpy,created_at,status,record", (q) => q.gte("created_at", since));
const newByDay = {};
for (const j of jd) {
  const r = (newByDay[jstDay(j.created_at)] ??= { runs: 0, cost: 0 });
  r.runs++;
  r.cost += Number(j.cost_jpy ?? 0);
}
console.log(`\n[C] 費用（日本時間の日別）: 旧方式＝収集時のAI読み取り（利用記録の推定・日別統計）／新方式＝シャドーの実行台帳`);
const allDays = [...new Set([...Object.keys(legacyByDay), ...stats.map((s) => s.day), ...Object.keys(newByDay)])].sort();
let lt = 0, nt = 0;
for (const k of allDays) {
  const l = legacyByDay[k] ?? { calls: 0, cost: 0, system: 0 };
  const s = stats.find((x) => x.day === k);
  const n = newByDay[k] ?? { runs: 0, cost: 0 };
  lt += Math.max(l.cost, Number(s?.cost_jpy ?? 0));
  nt += n.cost;
  console.log(`  ${k}: 旧方式 ${l.calls}回 ${yen(l.cost)}（日別統計 ${s ? `${s.ai_calls}回 ${yen(Number(s.cost_jpy))}` : "-"}）・新方式 ${n.runs}回 ${yen(n.cost)}`);
}
console.log(`  合計: 旧方式 ${yen(lt)}・新方式 ${yen(nt)}`);

// ---- D. 判定別の費用（候補ごと。新方式の実行台帳の合計）
const costBy = new Map();
const runsBy = new Map();
for (const j of jd) {
  costBy.set(j.candidate_id, (costBy.get(j.candidate_id) ?? 0) + Number(j.cost_jpy ?? 0));
  runsBy.set(j.candidate_id, (runsBy.get(j.candidate_id) ?? 0) + 1);
}
const byId = new Map(cands.map((c) => [c.id, c]));
const outcomeOf = (c) => {
  if (!c) return "候補なし";
  if (c.draft?.bulkReset) return "一括整理";
  const acts = Object.values(c.draft?.autoApply ?? {}).map((s) => s.action);
  if (acts.includes("created")) return "登録";
  if (acts.includes("updated")) return "更新（登録済みの抽選）";
  if (acts.includes("linked")) return "重複（既存に結び付け）";
  if (acts.length && acts.every((a) => a === "excluded")) return "除外（調査の後）";
  if (c.status === "excluded" && c.draft?.triage && /一次判定/.test(c.reasons?.[0] ?? "")) return "除外（一次判定）";
  if (c.status === "pending") return "保留（候補に残す）";
  return `その他（${c.status}）`;
};
const groups = {};
for (const [id, cost] of costBy) {
  const o = outcomeOf(byId.get(id));
  const g = (groups[o] ??= { n: 0, cost: 0, runs: 0, list: [] });
  g.n++;
  g.cost += cost;
  g.runs += runsBy.get(id);
  g.list.push(cost);
}
console.log(`\n[D] 判定別の新方式の費用（起点以降に実行した候補。1候補の全実行の合計）`);
for (const [k, g] of Object.entries(groups).sort((a, b) => b[1].n - a[1].n)) {
  const s = [...g.list].sort((a, b) => a - b);
  console.log(`  ${k}: ${g.n}候補・合計 ${yen(g.cost)}・平均 ${yen(g.cost / g.n)}・中央値 ${yen(s[Math.floor(s.length / 2)])}・最大 ${yen(s[s.length - 1])}・実行 ${g.runs}回`);
}
const tot = [...costBy.values()].reduce((a, b) => a + b, 0);
const created = groups["登録"]?.n ?? 0;
console.log(`  全体: ${costBy.size}候補・${yen(tot)}・平均 ${costBy.size ? yen(tot / costBy.size) : "-"}・新規登録1件あたりの総費用 ${created ? yen(tot / created) : "（登録なし）"}`);
// 新方式の段ごとの費用（実行台帳の記録: 一次判定 triage・調査と判断 proposal_shadow）
const kinds = tally(jd.map((j) => j.record?.kind ?? j.status));
console.log(`  実行の種類: ${JSON.stringify(kinds)}`);
const tri = jd.filter((j) => j.record?.kind === "triage");
if (tri.length) console.log(`  一次判定: ${tri.length}回・${yen(tri.reduce((a, j) => a + Number(j.cost_jpy ?? 0), 0))}（平均 ${yen(tri.reduce((a, j) => a + Number(j.cost_jpy ?? 0), 0) / tri.length)}）・判断 ${JSON.stringify(tally(tri.map((j) => j.record.scope)))}・深さ ${JSON.stringify(tally(tri.map((j) => j.record.effort)))}`);
const fin = jd.filter((j) => j.record?.kind === "finalize");
if (fin.length) console.log(`  最終判断: ${fin.length}回・${yen(fin.reduce((a, j) => a + Number(j.cost_jpy ?? 0), 0))}（平均 ${yen(fin.reduce((a, j) => a + Number(j.cost_jpy ?? 0), 0) / fin.length)}）`);
const ps = jd.filter((j) => j.record?.kind === "proposal_shadow" && j.record?.effort);
if (ps.length) console.log(`  調査の深さ別の費用: ${Object.entries(ps.reduce((m, j) => { const k = j.record.effort; (m[k] ??= { n: 0, c: 0 }); m[k].n++; m[k].c += Number(j.cost_jpy ?? 0); return m; }, {})).map(([k, v]) => `${k} ${v.n}回 平均${yen(v.c / v.n)}`).join("・")}・深くして調べ直し ${ps.filter((j) => j.record.escalated?.length).length}回`);

// ---- E. 保留・情報不足の内訳
const props = await all("registration_proposals", "candidate_id,decision,verified,end_reason,held_reasons,turns,cost_jpy,fields,created_at", (q) => q.eq("mode", "real").is("superseded_at", null).gte("created_at", since));
console.log(`\n[E] 登録案（現行の版・起点以降）: ${props.length}件 判断=${JSON.stringify(tally(props.map((p) => `${p.decision}${p.verified ? "" : "(未検証)"}`)))}`);
console.log(`  保留の理由（上位）: ${JSON.stringify(Object.entries(tally(props.flatMap((p) => (p.held_reasons ?? []).map((r) => r.split(":")[0])))).sort((a, b) => b[1] - a[1]).slice(0, 12))}`);
console.log(`  調査の終了理由: ${JSON.stringify(tally(props.map((p) => p.end_reason ?? "-")))}`);
const turns = props.map((p) => p.turns ?? 0);
console.log(`  1機会あたりの調査のターン: 平均 ${(turns.reduce((a, b) => a + b, 0) / Math.max(1, turns.length)).toFixed(1)}・費用 平均 ${yen(props.reduce((a, p) => a + Number(p.cost_jpy ?? 0), 0) / Math.max(1, props.length))}`);
const miss = (c, f) => !String(f(c.draft?.input ?? {}) ?? "").trim();
const rv = review;
console.log(`  確認待ち ${rv.length}件の旧方式の下書き: 系列なし ${rv.filter((c) => miss(c, (i) => i.chain?.name)).length}・商品なし ${rv.filter((c) => !(c.draft?.input?.items ?? []).some((x) => x.product?.name)).length}・締切なし ${rv.filter((c) => miss(c, (i) => i.applyDeadline?.date)).length}・下書きなし ${rv.filter((c) => !c.draft?.input).length}`);
console.log(`  確認待ちの理由（先頭の理由の書き出し）: ${JSON.stringify(Object.entries(tally(rv.map((c) => String(c.reasons?.[0] ?? "").replace(/[0-9０-９]+/g, "#").slice(0, 28)))).sort((a, b) => b[1] - a[1]).slice(0, 12))}`);
console.log(`  確認待ちの出所: ${JSON.stringify(tally(rv.map((c) => (c.dedupe_key.startsWith("x:") ? "X" : "Web"))))}・作成日 ${JSON.stringify(tally(rv.map((c) => jstDay(c.created_at))))}`);

// ---- F. 情報取得から確定までの時間
const lat = [];
for (const c of cands) {
  const at = Object.values(c.draft?.autoApply ?? {}).map((s) => s.at).filter((x) => x >= since).sort()[0];
  if (at) lat.push((new Date(at) - new Date(c.created_at)) / 3600e3);
}
lat.sort((a, b) => a - b);
console.log(`\n[F] 情報取得（候補の作成）から新方式の確定までの時間: ${lat.length}件・中央値 ${lat.length ? lat[Math.floor(lat.length / 2)].toFixed(1) : "-"}時間・最大 ${lat.length ? lat[lat.length - 1].toFixed(1) : "-"}時間`);

// ---- G. 新方式の待ち行列
const jobs = await all("shadow_jobs", "candidate_id,status,last_error,skip_reason,next_run_at,created_at,updated_at", (q) => q.in("status", ["queued", "leased"]));
const now = new Date().toISOString();
console.log(`\n[G] 新方式の待ち（未完了のジョブ）: ${jobs.length}件・期限の来たもの ${jobs.filter((j) => j.next_run_at <= now).length}・理由 ${JSON.stringify(tally(jobs.map((j) => j.last_error ?? "-")))}`);
const waitH = jobs.map((j) => (Date.now() - new Date(j.created_at)) / 3600e3).sort((a, b) => a - b);
if (waitH.length) console.log(`  待ち時間: 中央値 ${waitH[Math.floor(waitH.length / 2)].toFixed(1)}時間・最大 ${waitH[waitH.length - 1].toFixed(1)}時間`);
const recentJobs = await all("shadow_jobs", "status,last_error,skip_reason", (q) => q.gte("updated_at", since));
console.log(`  起点以降に更新されたジョブ: ${JSON.stringify(tally(recentJobs.map((j) => `${j.status}:${j.skip_reason ?? j.last_error ?? "-"}`)))}`);

// ---- H. 旧方式のその他のAI（自律探索）の費用
const disc = await all("discovery_runs", "started_at,status,cost_jpy", (q) => q.gte("started_at", since)).catch(() => null);
if (disc) {
  const byDay = {};
  for (const r of disc) {
    const x = (byDay[jstDay(r.started_at)] ??= { runs: 0, cost: 0 });
    x.runs++;
    x.cost += Number(r.cost_jpy ?? 0);
  }
  console.log(`\n[H] 自律探索（discovery_runs）: ${disc.length}回 ${Object.entries(byDay).map(([k, v]) => `${k}: ${v.runs}回 ${yen(v.cost)}`).join("・") || "なし"}`);
}

if (detail) {
  console.log(`\n[詳細] 候補ごとの新方式の費用（高い順20件）`);
  for (const [id, cost] of [...costBy].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    const c = byId.get(id);
    const ps = props.filter((p) => p.candidate_id === id);
    console.log(`  候補${id.slice(0, 8)} ${yen(cost)} 実行${runsBy.get(id)}回 → ${outcomeOf(c)} 機会${ps.length}（${ps.map((p) => `${p.decision}/${p.end_reason ?? "-"}/${p.turns ?? 0}t`).join(" ")}）`);
  }
}
