// UI・機能改善（2026-12）の移行前の確認（読み取りだけ）。npm run prod -- scripts/ui-improve-check.mjs --yes-production
// コレクションの状態・購入元の値の分布、相場の状態ランクの分布を数える。書き込みはしない。値の一覧は件数つきで標準出力にだけ出す（報告書には件数だけを書く）
import { createClient } from "@supabase/supabase-js";
import { assertProductionTarget } from "./lib/target.mjs";

assertProductionTarget("ui-improve-check.mjs");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const count = (rows, f) => rows.reduce((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {});
const all = async (table, cols) => {
  const out = [];
  for (let i = 0; ; i += 1000) {
    const r = await db.from(table).select(cols).range(i, i + 999);
    if (r.error) throw new Error(`${table}: ${r.error.message}`);
    out.push(...r.data);
    if (r.data.length < 1000) return out;
  }
};
const h = await all("card_holdings", "id,condition,source");
console.log(`コレクションの所有記録: ${h.length}件`);
console.log("  状態:", JSON.stringify(count(h, (r) => r.condition || "(空)")));
console.log("  購入元:", JSON.stringify(count(h, (r) => r.source || "(空)")));
for (const t of ["zukan_price_records", "zukan_cards", "market_prices", "market_purchases"]) {
  const r = await all(t, "condition");
  console.log(`${t}: ${r.length}件`, JSON.stringify(count(r, (x) => x.condition || "(空)")));
}
const chains = await all("chains", "id,name");
const stores = await all("stores", "id,name,chain_id");
console.log(`系列 ${chains.length}件・店舗 ${stores.length}件`);
const apps = await all("applications", "id,result_status,fulfillment_status");
console.log("応募の受取状態（当選のみ）:", JSON.stringify(count(apps.filter((a) => a.result_status === "won"), (a) => a.fulfillment_status)));
const items = await all("lottery_items", "unit,quantity");
console.log("抽選の商品の単位・数量:", JSON.stringify(count(items, (i) => `${i.unit}x${i.quantity}`)));
