// LIVE_SNAPSHOT_REVIEW の反映（利用者の指示 2026-11-29）。既定は dry-run（読むだけ）。書き込みは --execute。
//   npm run prod -- scripts/live-apply.mjs [--execute] --yes-production
// 反映するのは、根拠が十分なもの（照合が検証済み・原文で確認済み）だけ。判断が不確かなもの・未完了の候補は変えない。
//  ①重複の整理: 重複の側の抽選を非表示（archived_at。復元＝archived_at を null に戻す）。情報源URLは残す側に足す。応募の記録がある抽選は非表示にしない
//  ②商品の訂正: 880a9f26 の商品をフィギュアコレクションに（lottery_items の product_id を差し替え。元の product_id は記録に残す）
//  ③候補: 除外（status=excluded）・既存の抽選への結び付け（status=duplicate・lottery_id・情報源URLの追加）・新規の登録（既存の saveLottery）
// 変更の記録（元の値）を eval/live/apply-log.local.json に残す（復元用）。
import { register } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("live-apply.mjs");
register("./lib/ts-alias-loader.mjs", import.meta.url);
const EXEC = process.argv.includes("--execute");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hid = (await db.from("households").select("id")).data[0].id;

// 短いIDを完全なIDへ
const lots = (await db.from("lotteries").select("id,source_urls,archived_at,chain_id,store_id").eq("household_id", hid)).data ?? [];
const L = (p) => {
  const x = lots.filter((l) => l.id.startsWith(p));
  if (x.length !== 1) throw new Error(`抽選 ${p} を1件に特定できません`);
  return x[0];
};
const targetIds = JSON.parse(readFileSync("eval/live/targets.local.json", "utf8")).candidates;
const cands = (await db.from("collection_candidates").select("id,status,lottery_id,source_url").eq("household_id", hid).in("id", targetIds)).data ?? [];
const plan = [];
const C = (p) => {
  const x = cands.filter((c) => c.id.startsWith(p));
  if (x.length !== 1) throw new Error(`候補 ${p} を1件に特定できません`);
  if (!["pending", "failed"].includes(x[0].status) || x[0].lottery_id) { plan.push(`そのまま（すでに処理済み: ${p} ${x[0].status}）`); return null; }
  return x[0];
};
const applied = new Set(((await db.from("applications").select("lottery_id").in("lottery_id", lots.map((l) => l.id))).data ?? []).map((a) => a.lottery_id));

// ①重複: [非表示にする側, 残す側, 理由]
const DUPS = [
  ["16df775e", "56f8dc18", "ポケモンセンター 30th CELEBRATION（同じ締切 12/7 16:59・同じ応募先）"],
  ["5023a93e", "08dc2da6", "トレカプラザ55 30th カードセット（同じ商品・締切 11/30 23:59）"],
  ["77eb1774", "190f8d83", "ホビーサーチ 30th CELEBRATION（同じ受付）"],
  ["da1b619b", "10d34f58", "ホビーサーチ ハドウシーカー（同じ受付。締切のある側を残す）"],
  ["e098027e", "6074af75", "カードショップ オリオンベース ハドウシーカー（同じ受付）"],
  ["bac18d89", "ed1bb8d6", "トレカステーション 30th カードセット（同じ受付・締切 11/29 23:59）"],
  ["dec98851", "8162555d", "福福トレカ（原文は「ロケット団の栄光」＝8162555d と同じ抽選。商品の誤登録）"],
];
// ③候補の除外・結び付け・新規
const EXCLUDE = [
  ["22aa1d1d", "対象地域外（東京都・埼玉県・千葉県・神奈川県の店舗限定）"],
  ["d0ac3884", "ポケモンカード以外のTCGの商品"],
  ["063122f1", "ポケモンカード以外のTCGの商品（にじさんじ）"],
  ["f02c633a", "抽選ではない（抽選結果の発表の投稿）"],
];
const LINK = [
  ["db5008bc", "50232049"],
  ["19776e7c", "880a9f26"],
  ["640fc3ed", "880a9f26"],
  ["21544545", "10d34f58"],
  ["b7cb09cc", "cb405b4b"],
];
const NEW = []; // エディオンの新規登録は反映しない（系列マスターで「エディオン」がトレカキャピタルの別名になっている疑い）

const log = { at: new Date().toISOString(), execute: EXEC, archived: [], sourcesAdded: [], productFixed: [], excluded: [], linked: [], created: [] };
for (const [d, k, why] of DUPS) {
  const a = L(d), b = L(k);
  if (applied.has(a.id)) { plan.push(`残す（応募の記録あり）: ${d}`); continue; }
  if (a.archived_at) { plan.push(`すでに非表示: ${d}`); continue; }
  plan.push(`重複を非表示: ${d} → 残す ${k}（${why}）`);
  if (EXEC) {
    const add = (a.source_urls ?? []).filter((u) => !(b.source_urls ?? []).includes(u));
    const merged = [...(b.source_urls ?? []), ...add].slice(0, 10);
    if (add.length) {
      const r1 = await db.from("lotteries").update({ source_urls: merged }).eq("id", b.id);
      if (r1.error) throw new Error(`情報源の追加に失敗: ${k} ${r1.error.message}`);
      log.sourcesAdded.push({ id: b.id, before: b.source_urls, after: merged });
    }
    const r2 = await db.from("lotteries").update({ archived_at: new Date().toISOString() }).eq("id", a.id).is("archived_at", null);
    if (r2.error) throw new Error(`非表示に失敗: ${d} ${r2.error.message}`);
    log.archived.push({ id: a.id, keptId: b.id, why });
  }
}
// ②商品の訂正（880a9f26 → カードイラストフィギュアコレクション 30th CELEBRATION）
{
  const lot = L("880a9f26");
  const items = (await db.from("lottery_items").select("id,product_id").eq("lottery_id", lot.id)).data ?? [];
  const NAME = "カードイラストフィギュアコレクション 30th CELEBRATION";
  let prod = (await db.from("products").select("id").eq("household_id", hid).eq("official_name", NAME).maybeSingle()).data;
  plan.push(`商品の訂正: 880a9f26 の商品（${items.length}件）→「${NAME}」${prod ? "（既存の商品）" : "（商品を追加）"}`);
  if (EXEC && items.length === 1) {
    if (!prod) {
      const ins = await db.from("products").insert({ household_id: hid, official_name: NAME, packs_per_box: 1 }).select("id").single();
      if (ins.error) throw new Error(`商品の追加に失敗: ${ins.error.message}`);
      prod = ins.data;
    }
    const r = await db.from("lottery_items").update({ product_id: prod.id }).eq("id", items[0].id);
    if (r.error) throw new Error(`商品の訂正に失敗: ${r.error.message}`);
    log.productFixed.push({ lotteryId: lot.id, itemId: items[0].id, before: items[0].product_id, after: prod.id });
  }
}
// ③候補
const now = new Date().toISOString();
for (const [p, why] of EXCLUDE) {
  const c = C(p);
  if (!c) continue;
  plan.push(`候補を除外: ${p}（${why}）`);
  if (EXEC) {
    const r = await db.from("collection_candidates").update({ status: "excluded", job_state: "skipped", reasons: [`新方式の再評価（2026-11-29）: ${why}`], resolved_at: now, manual_state: "resolved", manual_resolved_at: now }).eq("id", c.id).eq("status", c.status).is("lottery_id", null);
    if (r.error) throw new Error(`除外に失敗: ${p} ${r.error.message}`);
    log.excluded.push({ id: c.id, before: { status: c.status } });
  }
}
// 情報源URLの追加（既存の appendSourceUrl と同じ規則: 同じURLは足さない・最大10件・確定情報には触れない）
const appendSourceUrl = async (_db, id, url) => { const cur = (await db.from("lotteries").select("source_urls").eq("id", id).single()).data?.source_urls ?? []; if (cur.includes(url) || cur.length >= 10) return false; const r = await db.from("lotteries").update({ source_urls: [...cur, url] }).eq("id", id); return !r.error; };
for (const [p, lp] of LINK) {
  const c = C(p);
  if (!c) continue;
  const target = L(lp);
  plan.push(`候補を既存に結び付け: ${p} → ${lp}`);
  if (EXEC) {
    const r = await db.from("collection_candidates").update({ status: "duplicate", lottery_id: target.id, job_state: "completed", reasons: ["新方式の再評価（2026-11-29）: 登録済みの抽選と同じ"], resolved_at: now, manual_state: "resolved", manual_resolved_at: now }).eq("id", c.id).is("lottery_id", null);
    if (r.error) throw new Error(`結び付けに失敗: ${p} ${r.error.message}`);
    if (c.source_url) await appendSourceUrl(db, target.id, c.source_url);
    log.linked.push({ id: c.id, lotteryId: target.id, before: { status: c.status } });
  }
}
if (NEW.length) {
  const { loadAppData, saveLottery } = await import("../src/lib/server/lottery-service.ts");
  const { draftFromProposal } = await import("../src/lib/server/proposals/confirm.ts");
  const recs = new Map();
  for (const r of ["live1", "live1b", "live1c"]) if (existsSync(`eval/intensive/runs/${r}.local.jsonl`)) for (const l of readFileSync(`eval/intensive/runs/${r}.local.jsonl`, "utf8").split("\n").filter(Boolean)) { const x = JSON.parse(l); recs.set(x.caseId, x); }
  const data = await loadAppData(db, hid);
  for (const p of NEW) {
    const c = C(p);
    if (!c) continue;
    const rec = recs.get(p).records[0];
    const fields = Object.fromEntries(Object.entries(rec.fields).map(([k, f]) => [k, { value: f.value ?? null }]));
    const draft = draftFromProposal({ fields, source_urls: [c.source_url].filter(Boolean), apply_unit: rec.applyUnit ?? "one_form_one" }, data, new Date(), c.source_url ?? undefined);
    plan.push(`候補を新規に登録: ${p}（${draft.input.chain.name}${draft.input.chain.id ? "＝既存の系列" : "＝系列を追加"}／${draft.input.store.name || "店舗なし"}／${draft.input.items.map((i) => i.product.name).join("+")}／締切 ${draft.input.applyDeadline.date} ${draft.input.applyDeadline.time}）`);
    if (EXEC) {
      const saved = await saveLottery(db, hid, null, { ...draft.input, sourceUrls: [c.source_url].filter(Boolean), isManaged: false, applications: [] }, null);
      if (!saved.ok) throw new Error(`登録に失敗: ${p} ${saved.error}`);
      await db.from("lotteries").update({ source_kind: "auto", is_new: true, registration_path: "auto_confirmed", confirmed_at: now }).eq("id", saved.value.id);
      await db.from("collection_candidates").update({ status: "auto_registered", job_state: "completed", lottery_id: saved.value.id, reasons: ["新方式の再評価（2026-11-29）: 確認のうえ登録"], resolved_at: now, completed_at: now, manual_state: "resolved", manual_resolved_at: now }).eq("id", c.id).is("lottery_id", null);
      log.created.push({ candidateId: c.id, lotteryId: saved.value.id });
    }
  }
}
console.log(plan.join("\n"));
if (EXEC) writeFileSync("eval/live/apply-log.local.json", JSON.stringify(log, null, 1));
console.log(EXEC ? `反映しました（記録: eval/live/apply-log.local.json）` : "dry-run（書き込みなし）");
