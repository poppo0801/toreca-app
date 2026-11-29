// LIVE_ERROR_ROOT_CAUSE の反映（利用者の承認 2026-11-29）。既定は dry-run（読むだけ）。書き込みは --execute。
//   npm run prod -- scripts/live-root-cause-apply.mjs [--execute] --yes-production
//  ①旧方式が作った重複・抽選ではない登録・対象地域外の抽選を非表示（archived_at。復元＝archived_at を null に戻す）。
//    重複は、情報源URLを残す側に足す。応募の記録がある抽選は非表示にしない。
//  ②旧方式の自動登録を止める（collection_settings.auto_register=false。戻す＝設定画面で自動登録を ON）。収集・候補の作成は続く。
// 変更の記録（元の値）を eval/live/apply-log2.local.json に残す（復元用）。
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("live-root-cause-apply.mjs");
const EXEC = process.argv.includes("--execute");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hid = (await db.from("households").select("id")).data[0].id;
const lots = (await db.from("lotteries").select("id,source_urls,archived_at").eq("household_id", hid)).data ?? [];
const L = (p) => {
  const x = lots.filter((l) => l.id.startsWith(p));
  if (x.length !== 1) throw new Error(`抽選 ${p} を1件に特定できません`);
  return x[0];
};
const applied = new Set(((await db.from("applications").select("lottery_id").in("lottery_id", lots.map((l) => l.id))).data ?? []).map((a) => a.lottery_id));

// [非表示にする側, 残す側（重複のときだけ）, 理由]
const ARCHIVE = [
  ["18838ab4", "08dc2da6", "重複: トレカプラザ55 30th（店舗が未確定の告知と通販の登録が同じ抽選）"],
  ["e5697147", "d2a16861", "重複: KIRIN（まとめ投稿からの店舗なしの登録）"],
  ["c964c31f", "6a245b3e", "重複: GEO ハドウシーカー（日時・商品がそろった側を残す）"],
  ["212652e2", "eb598012", "重複: TCGshop193（系列の表記ゆれ「193」・同じ締切 12/3）"],
  ["3ad5e75f", null, "抽選ではない: セブンネットの当選率アンケートの投稿"],
  ["f69f311f", null, "抽選ではない: 楽天ブックスの抽選結果の告知"],
  ["49b849b9", null, "対象地域外: PAO（東京・埼玉・千葉・神奈川の店頭受取）"],
  ["6e864a93", null, "対象地域外: 竜星のPAO（東京・埼玉・千葉・神奈川の店頭受取）"],
];

const plan = [];
const log = { at: new Date().toISOString(), execute: EXEC, archived: [], sourcesAdded: [], settings: null };
for (const [d, k, why] of ARCHIVE) {
  const a = L(d);
  const b = k ? L(k) : null;
  if (applied.has(a.id)) { plan.push(`残す（応募の記録あり）: ${d}`); continue; }
  if (a.archived_at) { plan.push(`すでに非表示: ${d}`); continue; }
  if (b?.archived_at) { plan.push(`残す（残す側 ${k} が非表示のため）: ${d}`); continue; }
  plan.push(`非表示: ${d}${k ? ` → 残す ${k}` : ""}（${why}）`);
  if (!EXEC) continue;
  if (b) {
    const add = (a.source_urls ?? []).filter((u) => !(b.source_urls ?? []).includes(u));
    const merged = [...(b.source_urls ?? []), ...add].slice(0, 10);
    if (add.length && merged.length > (b.source_urls ?? []).length) {
      const r1 = await db.from("lotteries").update({ source_urls: merged }).eq("id", b.id);
      if (r1.error) throw new Error(`情報源の追加に失敗: ${k} ${r1.error.message}`);
      log.sourcesAdded.push({ id: b.id, before: b.source_urls, after: merged });
    }
  }
  const r2 = await db.from("lotteries").update({ archived_at: new Date().toISOString() }).eq("id", a.id).is("archived_at", null);
  if (r2.error) throw new Error(`非表示に失敗: ${d} ${r2.error.message}`);
  log.archived.push({ id: a.id, keptId: b?.id ?? null, why });
}

const s = (await db.from("collection_settings").select("auto_register").eq("household_id", hid).maybeSingle()).data;
plan.push(`自動登録: ${s?.auto_register === false ? "すでに OFF" : "ON → OFF"}`);
if (EXEC && s && s.auto_register !== false) {
  const r = await db.from("collection_settings").update({ auto_register: false }).eq("household_id", hid);
  if (r.error) throw new Error(`自動登録の設定の変更に失敗: ${r.error.message}`);
  log.settings = { before: { auto_register: s.auto_register }, after: { auto_register: false } };
}

const count = async () => (await db.from("lotteries").select("id", { count: "exact", head: true }).eq("household_id", hid).is("archived_at", null)).count;
console.log(plan.join("\n"));
console.log(`表示中の抽選（全期間）: ${await count()} 件`);
if (EXEC) writeFileSync("eval/live/apply-log2.local.json", JSON.stringify(log, null, 1));
console.log(EXEC ? "反映しました（記録: eval/live/apply-log2.local.json）" : "dry-run（書き込みなし）");
