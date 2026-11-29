// LIVE_SNAPSHOT_REVIEW §2: 実地検証の照合の入力を作る（ローカル・AIは呼ばない）。
//   node scripts/live-identity-prepare.mjs --run=live1
// 入力: eval/live/snapshot.local.json（対象）・eval/live/targets.local.json（抽選の代表の候補）・eval/intensive/runs/<run>.local.jsonl（今回の再判定）・eval/intensive/cases.local.json（原文）
// 出力: eval/identity/live-cases.local.json（機会ごと。基準時刻＝いま。自分自身の抽選＝この候補が作った・結び付いた抽選は相手から除く）
//   - 全情報の抽選（代表の候補の新AIの機会）: 相手＝他の全ての抽選（自分自身を除く）。同じと判断されたら「既存どうしの二重登録」の疑い
//   - 抽選候補: 相手＝全ての抽選＋他の候補の機会
import { readFileSync, writeFileSync } from "node:fs";

const run = process.argv.find((a) => a.startsWith("--run="))?.slice(6) ?? "live1";
const snap = JSON.parse(readFileSync("eval/live/snapshot.local.json", "utf8"));
const targets = JSON.parse(readFileSync("eval/live/targets.local.json", "utf8"));
const rows = JSON.parse(readFileSync("eval/intensive/cases.local.json", "utf8")).rows;
const recs = new Map();
for (const rn of run.split(",")) for (const l of readFileSync(`eval/intensive/runs/${rn}.local.jsonl`, "utf8").split("\n").filter(Boolean)) {
  const r = JSON.parse(l);
  recs.set(r.caseId, r);
}
const now = new Date().toISOString();
const selfOf = new Map();
for (const l of snap.lotteries) for (const c of l.sourceCandidates) selfOf.set(c.id, [...(selfOf.get(c.id) ?? []), l.id]);
const out = [];
const add = (candId, role, lotteryId) => {
  const r = recs.get(candId.slice(0, 8));
  const row = rows.find((x) => x.id === candId);
  if (!r || !row) return;
  const items = (r.records ?? []).filter((x) => x.decision === "register" || x.decision === "tentative").map((x) => ({ itemNo: x.itemNo, decision: x.decision, sourceUrls: x.sourceUrls ?? [], pages: (x.pages ?? []).map((p) => ({ url: p.url })), fields: Object.fromEntries(Object.entries(x.fields).map(([k, f]) => [k, { value: f.value ?? null, quote: f.quote ?? null }])) }));
  if (!items.length) return;
  out.push({ caseId: candId.slice(0, 8), candidateId: candId, role, lotteryId: lotteryId ?? null, basisAt: now, postUrl: row.sourceUrl, text: String(row.post?.text ?? row.title ?? "").slice(0, 1500), items, selfLotteryIds: [...new Set([...(selfOf.get(candId) ?? []), ...(lotteryId ? [lotteryId] : [])])] });
};
for (const t of targets.rep) add(t.candidate, "lottery", t.lottery);
// 全情報の抽選の登録内容そのもの（原文の保存が無い抽選も含む）。登録済みの値で、他の抽選と照合する（既存どうしの二重登録の検出）
const fx = (x) => (x ? (x.at ? new Date(new Date(x.at).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : x.date ? `${x.date}${x.time ? " " + x.time : ""}` : null) : null);
for (const l of snap.lotteries.filter((x) => x.inMain)) {
  out.push({ caseId: `L${l.id.slice(0, 7)}`, candidateId: l.sourceCandidates[0]?.id ?? l.id, role: "lottery_record", lotteryId: l.id, basisAt: now, postUrl: l.sourceUrls[0] ?? null, text: "", selfLotteryIds: [l.id], items: [{ itemNo: 1, decision: "register", sourceUrls: l.sourceUrls, pages: [], fields: { store: { value: `${l.chain}${l.store && l.store !== "通販" ? " " + l.store : l.store === "通販" ? " 通販" : ""}`, quote: null }, product: { value: l.products.join(" ／ "), quote: null }, apply_start: { value: fx(l.applyStart), quote: null }, deadline: { value: fx(l.applyDeadline), quote: null }, apply_unit: { value: l.storeMode === "select_on_apply" ? "store_select" : "one_form_one", quote: null } } }] });
}
for (const c of targets.candidates) add(c, "candidate", null);
writeFileSync("eval/identity/live-cases.local.json", JSON.stringify({ at: now, run, cases: out }));
console.log(JSON.stringify({ 機会のある対象: out.length, 抽選: out.filter((x) => x.role === "lottery").length, 候補: out.filter((x) => x.role === "candidate").length, 機会: out.reduce((s, x) => s + x.items.length, 0) }));
