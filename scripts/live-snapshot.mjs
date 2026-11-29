// LIVE_SNAPSHOT_REVIEW §1: 現在の「全情報」と「抽選候補」の対象を、画面と同じ関数で特定し、スナップショットとして固定する（本番・読み取りのみ・AIは呼ばない）。
//   npm run prod -- scripts/live-snapshot.mjs --yes-production
// 画面の件数: 全情報＝lottery-board の selectLotteries（タブ all・既定の絞り込み・プロフィール基準）、抽選候補＝候補の画面の条件（確認待ち・未登録・受付終了を除く・ティーザー除外）。
// 出力（Git管理外）: eval/live/snapshot.local.json（抽選・候補・登録案・保存文書の有無の一覧）。画面には件数・状態・短いIDだけを出す（原文・個人情報は出さない）。
import { register } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("live-snapshot.mjs");
register("./lib/ts-alias-loader.mjs", import.meta.url);
const { selectLotteries, defaultFiltersFor } = await import("../src/lib/lottery-view.ts");
const { loadAppData } = await import("../src/lib/server/lottery-service.ts");
const { NOT_INTERNAL_TEASER } = await import("../src/lib/collector/teaser-filter.ts");
const { closedReviewIds } = await import("../src/lib/server/collector/closed-ids.ts");
const { buildListRows } = await import("../src/lib/lottery-group.ts");
const { KANSAI3 } = await import("../src/lib/region-filter.ts");

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const now = new Date();
const jst = new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const hh = await db.from("households").select("id");
if (hh.error || (hh.data ?? []).length !== 1) throw new Error("世帯を1つに特定できません");
const hid = hh.data[0].id;
const data = await loadAppData(db, hid);
const profiles = (await db.from("profiles").select("id,label,is_admin,active,sort_order").eq("household_id", hid).eq("active", true).order("sort_order")).data ?? [];
// 全情報（プロフィールごとに件数が変わりうる。管理者のプロフィールを主に、全員分の件数を出す）
const perProfile = profiles.map((p) => {
  const f = { ...defaultFiltersFor("all"), prefectures: [...KANSAI3] }; // 画面の既定の地域（関西3県。lottery-board の初期値）
  const ls = selectLotteries(data, "all", f, now, p.id);
  return { profile: p.id.slice(0, 8), admin: !!p.is_admin, lotteries: ls.length, rows: buildListRows(ls, data).length, ids: ls.map((l) => l.id) };
});
console.log(`着手時刻（日本時間）: ${jst}`);
console.log("全情報（タブ all・既定の絞り込み）", JSON.stringify(perProfile.map(({ ids, ...x }) => x)));
const main = perProfile.find((x) => x.admin) ?? perProfile[0];
const allIds = new Set(perProfile.flatMap((x) => x.ids));
// 抽選候補（候補の画面と同じ条件）
const rev = await db.from("collection_candidates").select("id,status,kind,job_state,lottery_id,source_url,x_post_id,title,created_at,fetched_at,reasons,draft").eq("household_id", hid).eq("job_state", "review").in("status", ["pending", "failed"]).is("lottery_id", null).or(NOT_INTERNAL_TEASER).order("created_at", { ascending: false }).limit(500);
if (rev.error) throw new Error(`候補を読めません: ${rev.error.message}`);
const closed = await closedReviewIds(db, now);
const cands = (rev.data ?? []).filter((c) => !closed.has(c.id));
console.log(`抽選候補: ${cands.length} 件（確認待ち ${rev.data.length}・受付終了で除く ${rev.data.length - cands.length}）`);
// 抽選の元の候補（その抽選を作った・結び付けた候補）と登録案
const lotIds = [...allIds];
const srcC = lotIds.length ? ((await db.from("collection_candidates").select("id,lottery_id,status,source_url,x_post_id,created_at,fetched_at").in("lottery_id", lotIds)).data ?? []) : [];
const candIds = [...new Set([...cands.map((c) => c.id), ...srcC.map((c) => c.id)])];
const props = [];
for (let i = 0; i < candIds.length; i += 100) {
  const r = await db.from("registration_proposals").select("id,candidate_id,item_no,version,decision,verified,prompt_version,end_reason,mode,judged_at,fields").in("candidate_id", candIds.slice(i, i + 100)).is("superseded_at", null);
  if (r.error) throw new Error(`登録案を読めません: ${r.error.message}`);
  props.push(...r.data);
}
const docs = [];
for (let i = 0; i < candIds.length; i += 100) {
  const r = await db.from("evidence_documents").select("candidate_id,origin").in("candidate_id", candIds.slice(i, i + 100));
  if (r.error) throw new Error(`保存文書を読めません: ${r.error.message}`);
  docs.push(...r.data);
}
const byCand = (id) => props.filter((p) => p.candidate_id === id);
const chain = new Map(data.chains.map((c) => [c.id, c.name]));
const store = new Map(data.stores.map((s) => [s.id, s]));
const prod = new Map(data.products.map((p) => [p.id, p.officialName]));
const lots = data.lotteries.filter((l) => allIds.has(l.id)).map((l) => {
  const src = srcC.filter((c) => c.lottery_id === l.id);
  return { id: l.id, chain: chain.get(l.chainId) ?? "", store: store.get(l.storeId)?.name ?? "", prefecture: store.get(l.storeId)?.prefecture ?? "", storeMode: l.storeMode, selectable: (l.selectableStores ?? []).map((s) => s.name ?? s).slice(0, 30), products: l.items.map((i) => prod.get(i.productId) ?? ""), applyStart: l.applyStart ?? null, applyDeadline: l.applyDeadline ?? null, result: l.resultDate ?? null, sourceUrls: l.sourceUrls ?? [], sourceKind: l.sourceKind, createdAt: l.createdAt, inMain: main.ids.includes(l.id), sourceCandidates: src.map((c) => ({ id: c.id, status: c.status, url: c.source_url, fetchedAt: c.fetched_at, proposals: byCand(c.id).length, newAi: byCand(c.id).filter((p) => p.mode === "real").map((p) => ({ item: p.item_no, decision: p.decision, verified: p.verified, version: p.prompt_version, identity: p.fields?._identity?.identity?.relation ?? null, pending: p.fields?._identity?.identity?.pending ?? null })), docs: docs.filter((d) => d.candidate_id === c.id).length })) };
});
const candRows = cands.map((c) => ({ id: c.id, status: c.status, kind: c.kind, url: c.source_url, xPostId: c.x_post_id, title: c.title, createdAt: c.created_at, fetchedAt: c.fetched_at, legacy: { input: c.draft?.input ?? null, reasons: (c.reasons ?? []).slice(0, 6) }, newAi: byCand(c.id).filter((p) => p.mode === "real").map((p) => ({ id: p.id, item: p.item_no, decision: p.decision, verified: p.verified, version: p.prompt_version, end: p.end_reason, judgedAt: p.judged_at, store: p.fields?.store?.value ?? null, product: p.fields?.product?.value ?? null, deadline: p.fields?.deadline?.value ?? null, identity: p.fields?._identity?.identity ?? null })), docs: docs.filter((d) => d.candidate_id === c.id).length }));
mkdirSync("eval/live", { recursive: true });
writeFileSync("eval/live/snapshot.local.json", JSON.stringify({ at: now.toISOString(), jst, householdId: hid, mainProfile: main.profile, counts: { allTab: perProfile.map(({ ids, ...x }) => x), candidates: cands.length }, lotteries: lots, candidates: candRows }, null, 1));
const tally = (xs, f) => xs.reduce((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});
console.log("全情報の抽選（主のプロフィール）", JSON.stringify({ 件数: lots.filter((l) => l.inMain).length, 元の候補あり: lots.filter((l) => l.inMain && l.sourceCandidates.length).length, 新AIの評価あり: lots.filter((l) => l.inMain && l.sourceCandidates.some((c) => c.newAi.length)).length, 由来: tally(lots.filter((l) => l.inMain), (l) => l.sourceKind) }));
console.log("抽選候補", JSON.stringify({ 件数: candRows.length, 新AIの評価あり: candRows.filter((c) => c.newAi.length).length, 最新版10z18: candRows.filter((c) => c.newAi.some((p) => p.version === "10z-18")).length, 照合あり: candRows.filter((c) => c.newAi.some((p) => p.identity)).length, 保存文書あり: candRows.filter((c) => c.docs).length, 状態: tally(candRows, (c) => `${c.status}:${c.kind}`) }));
