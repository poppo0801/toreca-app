// LIVE_SNAPSHOT_REVIEW §5: 実地検証の比較表（ローカル・AIは呼ばない）。
//   node scripts/live-compare.mjs --run=live1 --identity=live-id1
// 出力（Git管理外）: eval/live/compare.local.md（全対象の一覧）。旧方式（登録内容・候補の下書き）と新方式（再判定・照合）を並べ、差と推奨対応を示す。
// 推奨対応は人が確認するための区分（変更しない／訂正案／結び付け案／除外案／新規案／要確認／未完了）で、既存のデータは変えない。
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const run = arg("run", "live1");
const idRun = arg("identity", "live-id1");
const snap = JSON.parse(readFileSync("eval/live/snapshot.local.json", "utf8"));
const targets = JSON.parse(readFileSync("eval/live/targets.local.json", "utf8"));
const recs = new Map(run.split(",").flatMap((rn) => readFileSync(`eval/intensive/runs/${rn}.local.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).map((r) => [r.caseId, r]));
const ids = existsSync(`eval/identity/runs/${idRun}.local.jsonl`) ? readFileSync(`eval/identity/runs/${idRun}.local.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.key) : [];
const idOf = (key) => ids.find((x) => x.key === key)?.result ?? null;
const lotById = new Map(snap.lotteries.map((l) => [l.id, l]));
const nz = (s) => String(s ?? "").normalize("NFKC").replace(/[\s　()（）・／/「」"]+/g, "").toLowerCase();
const fx = (x) => (x ? (x.at ? new Date(new Date(x.at).getTime() + 9 * 3600e3).toISOString().slice(5, 16).replace("T", " ") : x.date ? `${x.date.slice(5)}${x.time ? " " + x.time : ""}` : "") : "");
const short = (s, n = 26) => (String(s ?? "").length > n ? `${String(s).slice(0, n)}…` : String(s ?? ""));
const rel = (r) => (!r ? "未照合" : r.pending ? `未照合(${r.pending})` : r.relation === "same" || r.relation === "update" ? `${r.relation === "same" ? "同じ" : "更新"}→${r.targetId?.startsWith("p:") ? "候補" : lotById.get(r.targetId)?.chain ?? r.targetId?.slice(0, 8)}${r.targetId && !r.targetId.startsWith("p:") ? `(${r.targetId.slice(0, 8)})` : ""}` : r.relation === "same_campaign_other" ? "同企画の別機会" : r.relation === "independent" ? "独立" : "不明");
const nameDiff = (oldName, newName) => {
  if (!newName) return "";
  const a = nz(oldName), b = nz(newName);
  if (!a) return "旧に名前なし";
  return a === b || a.includes(b) || b.includes(a) ? "" : "名前の差";
};
const lines = [];
const tally = {};
const bump = (k) => (tally[k] = (tally[k] ?? 0) + 1);
lines.push(`# 実地検証の比較表（${snap.jst} 時点の対象・新方式 ${run}・照合 ${idRun}）`, "", "既存のデータは変更していない。推奨対応は人が確認するための区分。", "");
lines.push("## 全情報（登録済みの抽選）", "", "| 抽選 | 旧: 系列／店舗 | 旧: 商品 | 旧: 締切 | 新: 判断 | 新: 店舗 | 新: 商品 | 新: 締切 | 照合（新の機会） | 照合（登録内容） | 差 | 推奨対応 | 費用 |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const t of targets.rep) {
  const l = lotById.get(t.lottery);
  if (!l?.inMain) continue;
  const r = recs.get(t.candidate.slice(0, 8));
  const rec = r?.records?.[0];
  const f = rec?.fields ?? {};
  const idNew = idOf(`${t.candidate.slice(0, 8)}#${rec?.itemNo ?? 1}`);
  const idRec = idOf(`L${l.id.slice(0, 7)}#1`);
  const decision = !r ? "保存原文なし" : !rec ? "判断なし" : `${rec.decision}${rec.verified ? "" : "(未検証)"}${f.exclude_reason?.value ? `:${short(f.exclude_reason.value, 14)}` : ""}`;
  const diffs = [nameDiff(`${l.chain}${l.store}`, f.store?.value), l.products.length && f.product?.value && !l.products.some((p) => nz(f.product.value).includes(nz(p)) || nz(p).includes(nz(f.product.value))) ? "商品の差" : "", fx(l.applyDeadline) && f.deadline?.value && !String(f.deadline.value).includes(fx(l.applyDeadline).slice(0, 5)) ? "締切の差" : ""].filter(Boolean);
  // 重複の疑いは、相手が「登録済みの抽選」のときだけ（相手が抽選候補なら、その候補をこの抽選に結び付ける案＝抽選の二重登録ではない）
  const isLot = (x) => !!x && (x.relation === "same" || x.relation === "update") && !x.pending && !!x.targetId && !x.targetId.startsWith("p:");
  const toCand = (x) => !!x && (x.relation === "same" || x.relation === "update") && !x.pending && !!x.targetId?.startsWith("p:");
  const dupRec = isLot(idRec);
  const dupNew = isLot(idNew);
  const pairTarget = dupRec ? idRec.targetId : dupNew ? idNew.targetId : null;
  const archived = pairTarget && snap.lotteries.every((x) => x.id !== pairTarget) ? "（相手は全情報の外の抽選）" : "";
  const rec1 = !r || !rec ? (dupRec ? "重複の疑い（要確認）" : "変更しない（再判定なし）") : rec.decision === "exclude" ? "除外案（いま受付終了・対象外など。元の登録の誤りとは限らない）" : dupRec || dupNew ? `重複の疑い（統合の案）${archived}` : toCand(idRec) || toCand(idNew) ? (diffs.includes("名前の差") ? "系列・店舗の訂正案（要確認）／候補の結び付け先" : "変更しない（候補の結び付け先）") : diffs.includes("名前の差") ? "系列・店舗の訂正案（要確認）" : diffs.length ? "項目の訂正案（要確認）" : rec.decision === "tentative" ? "要確認" : "変更しない";
  bump(`全情報:${rec1.replace(/（.*$/, "")}`);
  lines.push(`| ${l.id.slice(0, 8)} | ${short(`${l.chain}／${l.store}`)} | ${short(l.products.join("+"), 20)} | ${fx(l.applyDeadline)} | ${decision} | ${short(f.store?.value)} | ${short(f.product?.value, 20)} | ${short(f.deadline?.value, 16)} | ${rel(idNew)} | ${rel(idRec)} | ${diffs.join("・")} | ${rec1} | ${r ? `¥${r.costJpy.toFixed(2)}` : "-"} |`);
}
lines.push("", "## 抽選候補", "", "| 候補 | 旧: 下書きの系列／店舗 | 旧: 商品 | 旧: 締切 | 新: 判断 | 新: 店舗 | 新: 商品 | 新: 締切 | 照合 | 差 | 推奨対応 | 費用 |", "|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const cid of targets.candidates) {
  const c = snap.candidates.find((x) => x.id === cid);
  const r = recs.get(cid.slice(0, 8));
  const inp = c?.legacy?.input;
  const oldName = inp ? `${inp.chain?.name ?? ""}${inp.store?.name ? "／" + inp.store.name : ""}` : "";
  const oldProd = inp?.items?.map((i) => i.product?.name).join("+") ?? "";
  const oldDl = inp?.applyDeadline?.date ? `${inp.applyDeadline.date.slice(5)}${inp.applyDeadline.time ? " " + inp.applyDeadline.time : ""}` : "";
  const items = r?.records ?? [];
  if (!r) {
    bump("候補:保存原文なし・未判定");
    lines.push(`| ${cid.slice(0, 8)} | ${short(oldName)} | ${short(oldProd, 20)} | ${oldDl} | 保存原文なし | | | | | | 未完了（原文が無く再判定していない） | - |`);
    continue;
  }
  const none = items.filter((x) => x.decision === "none");
  if (none.length) { bump("候補:未完了の項目"); tally["候補:未完了の項目数"] = (tally["候補:未完了の項目数"] ?? 0) + none.length; lines.push(`| ${cid.slice(0, 8)}（${none.length}項目） | ${short(oldName)} | | | 判断なし（1候補¥25の上限） | | | | | | 未完了（上限で止まった。続きは追加の予算で） | - |`); }
  for (const rec of (items.length ? items : [null]).filter((x) => !x || x.decision !== "none")) {
    const f = rec?.fields ?? {};
    const idr = rec ? idOf(`${cid.slice(0, 8)}#${rec.itemNo}`) : null;
    const decision = !rec ? "判断なし" : `${rec.decision}${rec.verified ? "" : "(未検証)"}${f.exclude_reason?.value ? `:${short(f.exclude_reason.value, 14)}` : ""}`;
    const diffs = [nameDiff(oldName.replace("／", ""), f.store?.value)].filter(Boolean);
    const recm = !rec || rec.decision === "none" ? "未完了" : rec.decision === "exclude" ? "除外案" : idr?.pending ? "要確認（未照合）" : idr && (idr.relation === "same" || idr.relation === "update") ? "結び付け案（既存と同じ）" : rec.decision === "register" ? "新規案" : "要確認";
    bump(`候補:${recm.replace(/（.*$/, "")}`);
    lines.push(`| ${cid.slice(0, 8)}${items.length > 1 ? `#${rec?.itemNo}` : ""} | ${short(oldName)} | ${short(oldProd, 20)} | ${oldDl} | ${decision} | ${short(f.store?.value)} | ${short(f.product?.value, 20)} | ${short(f.deadline?.value, 16)} | ${rel(idr)} | ${diffs.join("・")} | ${recm} | ¥${r.costJpy.toFixed(2)} |`);
  }
}
const cost = [...recs.values()].filter((r) => targets.rep.some((t) => t.candidate.startsWith(r.caseId)) || targets.candidates.some((c) => c.startsWith(r.caseId))).reduce((s, r) => s + r.costJpy, 0);
const idCost = ids.reduce((s, x) => s + Number(x.costJpy ?? 0), 0);
lines.push("", `集計: ${JSON.stringify(tally)}`, `費用: 再判定 ¥${cost.toFixed(2)}（${recs.size}件）・照合 ¥${idCost.toFixed(2)}（${ids.length}項目）`);
writeFileSync("eval/live/compare.local.md", lines.join("\n"));
console.log(JSON.stringify(tally), `再判定 ¥${cost.toFixed(2)}・照合 ¥${idCost.toFixed(2)}`);
