// 同一抽選・同一ユーザー（プロフィール）に応募中（state=applied）の行が複数あるものを点検・修復する（Issue #257）。既定は調査のみ（DBは変更しない）。
//
//   npm run prod -- scripts/repair-duplicate-applications.mjs --yes-production              # 調査のみ
//   npm run prod -- scripts/repair-duplicate-applications.mjs --execute --yes-production    # 修復（事前に npm run backup:full。利用者の承認後）
//
// 修復の方針（削除はしない。取り消し可能な方法だけ）:
//  - 残す行: 当落が確定している行 > 購入手続き済みの行 > 古い行（created_at）の順。
//  - 余った行は、当落が未定（pending）・購入関連なし・購入記録なし・商品別結果がすべて未定のときだけ state='cancelled' にする（表示・集計から外れる）。
//  - 余った行に当落や購入の記録があるときは変更せず「要確認」として報告する（人が統合を判断）。
import { createClient } from "@supabase/supabase-js";

try { process.loadEnvFile(".env.local"); } catch { /* 環境変数が既にある場合 */ }
const execute = process.argv.includes("--execute");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const must = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data ?? []; };
const apps = [];
for (let from = 0; ; from += 1000) {
  const page = await must(db.from("applications").select("id,household_id,lottery_id,service_account_id,state,result_status,fulfillment_status,created_at").eq("state", "applied").order("id").range(from, from + 999));
  apps.push(...page);
  if (page.length < 1000) break;
}
const accounts = await must(db.from("service_accounts").select("id,managed_by_profile_id"));
const profileOf = new Map(accounts.map((a) => [a.id, a.managed_by_profile_id]));
const groups = new Map();
for (const a of apps) {
  const p = profileOf.get(a.service_account_id);
  if (!p) continue;
  const k = `${a.lottery_id}|${p}`;
  groups.set(k, [...(groups.get(k) ?? []), a]);
}
const rank = (a) => (a.result_status !== "pending" ? 0 : a.fulfillment_status !== "none" ? 1 : 2);
let dupGroups = 0, cancellable = 0, review = 0;
for (const [k, rows] of groups) {
  if (rows.length < 2) continue;
  dupGroups++;
  rows.sort((x, y) => rank(x) - rank(y) || x.created_at.localeCompare(y.created_at));
  const [keep, ...extra] = rows;
  for (const e of extra) {
    const purchases = await must(db.from("purchases").select("id").eq("application_id", e.id).limit(1));
    const items = await must(db.from("application_item_results").select("result_status").eq("application_id", e.id));
    const safe = e.result_status === "pending" && e.fulfillment_status === "none" && purchases.length === 0 && items.every((r) => r.result_status === "pending");
    console.log(`${safe ? "取消可" : "要確認"} lottery=${k.split("|")[0]} 残す=${keep.id} 余り=${e.id} (結果=${e.result_status}, 手続=${e.fulfillment_status})`);
    if (!safe) { review++; continue; }
    cancellable++;
    if (execute) {
      const { error } = await db.from("applications").update({ state: "cancelled" }).eq("id", e.id).eq("household_id", e.household_id).eq("state", "applied");
      if (error) console.error(`  失敗: ${error.message}`);
    }
  }
}
console.log(`重複グループ ${dupGroups} / 取消可 ${cancellable} / 要確認 ${review} / ${execute ? "実行済み" : "調査のみ（--execute で修復）"}`);
