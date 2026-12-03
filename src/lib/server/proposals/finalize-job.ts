/**
 * 登録内容の最終判断（finalize.ts）の入力作り・実行・費用の記録・登録フォームの値への変換。
 *  - 入力は保存済みのもの（登録案・原文・調査で読んだページ）と、いまのマスター・抽選・候補だけ。外部へは取りに行かない（保存済みの解析を再利用する）。
 *  - IDは短い記号（c1・s1・p1・t1）にして渡し、返ってきた記号だけを元のIDへ戻す（渡していないIDは使えない）。
 *  - 費用は実行台帳（shadow_judgments。kind=finalize）に必ず記録する。記録できなければ失敗として返す（呼び出し側が止める）。
 */
import { evidenceFromLastGood } from "@/lib/collector/evidence";
import { SELECT_STORE_PLACEHOLDER } from "@/lib/applied-store";
import { isOnlineStore } from "@/lib/store-online";
import type { LotteryInput } from "@/lib/lottery-input";
import type { Db } from "@/lib/server/lottery-service";
import type { AppData } from "@/types/domain";
import { FINALIZE_VERSION, runFinalize, shortlist, type FinalizeAi, type FinalizeInput, type FinalPlan } from "@/lib/judgment/xsource/finalize";
import { opportunityFromRecord, retrieveIdentityCandidates } from "@/lib/judgment/xsource/opportunity-identity";
import { draftFromProposal, type ProposalRowForConfirm } from "./confirm";
import { loadBestDocument } from "./evidence-store";
import { loadUserRegion, postFromCandidate, regionFitNote, withFullPostText, type CandidateRow } from "./generate";
import { loadLiveTargets, type LiveTarget } from "./identity-store";

type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const PAGE_MAX = 5_000;
const TARGET_MAX = 10;

/** 候補の draft.finalPlans[proposal_key] に保存する最終判断（同じ登録案・同じ相手なら再利用し、二重に費用を掛けない） */
export interface StoredPlan {
  v: typeof FINALIZE_VERSION;
  proposalId: string;
  at: string;
  plan: FinalPlan;
  issues: string[];
  /** 判断したときに照らした登録済みの抽選（これ以外の似た抽選が増えたら判断し直す） */
  seen: string[];
  runs: number;
  costJpy: number;
  /** 判断の後に状況が変わった（次の実行で判断し直す）・判断し直すときに必ず照らす抽選 */
  rerun?: boolean;
  also?: string[];
}
export const readPlans = (draft: unknown): Record<string, StoredPlan> => ((draft as { finalPlans?: Record<string, StoredPlan> } | null)?.finalPlans ?? {});

/** ページの長い本文から、引用の周りと先頭だけを残す（全体が短ければそのまま） */
export function excerpt(text: string, quotes: readonly string[], max = PAGE_MAX): string {
  if (text.length <= max) return text;
  const parts = [text.slice(0, Math.round(max * 0.5))];
  for (const q of quotes) {
    const at = q.length >= 4 ? text.indexOf(q.slice(0, 40)) : -1;
    if (at >= parts[0].length) parts.push(text.slice(Math.max(0, at - 300), at + 600));
  }
  return parts.join("\n…\n").slice(0, max);
}

/** この登録案が照らす相手（いまの状態）。AIは呼ばない */
export async function currentTargets(db: Db, householdId: string, row: ProposalRowForConfirm, o: { now: Date; sourceUrl: string | null; doneKeys: ReadonlySet<string>; include?: readonly string[] }): Promise<LiveTarget[] | null> {
  const live = await loadLiveTargets(db, householdId, { now: o.now, candidateId: row.candidate_id, skipKeys: new Set([row.proposal_key, ...o.doneKeys]) });
  if (!live.ok) return null;
  const opp = opportunityFromRecord({ proposalKey: row.proposal_key, decision: row.decision, sourceUrls: row.source_urls ?? [], fields: row.fields as never, pages: row.pages ?? [] }, o.sourceUrl ? [o.sourceUrl] : []);
  const picked = retrieveIdentityCandidates(opp, live.items, { max: TARGET_MAX }).map((x) => x.target as LiveTarget);
  // 調査時の照合の相手が登録済みの抽選なら、必ず含める
  const prev = row.fields._identity?.identity?.targetId;
  const must = new Set([...(prev ? [prev] : []), ...(o.include ?? [])]);
  return [...picked, ...live.items.filter((x) => must.has(x.id) && !picked.some((y) => y.id === x.id))];
}

export interface FinalizeArgs {
  db: Db;
  householdId: string;
  row: ProposalRowForConfirm;
  candidate: CandidateRow;
  targets: LiveTarget[];
  data: AppData;
  now: Date;
}

/** 最終判断の入力と、短い記号→元のIDの対応 */
export async function buildFinalizeInput(a: FinalizeArgs): Promise<{ input: FinalizeInput; ids: Map<string, string> }> {
  const f = a.row.fields;
  const quotes = Object.entries(f).filter(([k]) => !k.startsWith("_")).map(([, v]) => v?.quote ?? "").filter((q) => q.length >= 4);
  const sources: FinalizeInput["sources"] = [];
  const raw = postFromCandidate(a.candidate);
  if (raw) {
    const post = await withFullPostText(a.db, a.householdId, a.candidate, raw);
    sources.push({ label: "収集した告知の本文", text: excerpt(post.text, quotes) });
    if (post.notes?.length) sources.push({ label: "収集時の注記", text: post.notes.slice(0, 4).join("\n").slice(0, 1200) });
  }
  const urls = [...new Set((a.row.pages ?? []).map((p) => p.url).filter((u): u is string => !!u))].slice(0, 3);
  for (const u of urls) {
    const d = await loadBestDocument(a.db, a.householdId, a.candidate.id, u);
    if (d) sources.push({ label: `読んだページ ${hostOf(u)}`, text: excerpt(d.text, quotes) });
  }
  if (!urls.length) for (const l of (evidenceFromLastGood(a.candidate.last_good)?.linkedPages ?? []).slice(0, 2)) sources.push({ label: `リンク先 ${hostOf(l.url)}`, text: l.text.slice(0, 2000) });
  const seen = new Set<string>();
  const uniq = sources.filter((s) => (seen.has(s.text) ? false : (seen.add(s.text), true)));

  const ids = new Map<string, string>();
  const back = new Map<string, string>();
  const short = (p: string, id: string): string => {
    const key = `${p}:${id}`;
    let k = back.get(key);
    if (!k) { k = `${p}${[...back.keys()].filter((x) => x.startsWith(`${p}:`)).length + 1}`; back.set(key, k); ids.set(k, id); }
    return k;
  };
  const storeText = `${f.chain?.value ?? ""} ${f.store?.value ?? ""}`.trim();
  const chains = a.data.chains.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, aliases: c.aliases ?? [] }));
  const near = new Set(shortlist(storeText, chains, 5).map((c) => c.id));
  const tops = chains.length <= 5 ? new Set(chains.map((c) => c.id)) : near;
  const stores = a.data.stores.filter((s) => !s.archived && tops.has(s.chainId) && s.name !== SELECT_STORE_PLACEHOLDER);
  const chainName = new Map(a.data.chains.map((c) => [c.id, c.name]));
  const products = a.data.products.filter((p) => !p.archived).map((p) => ({ id: p.id, name: p.officialName, aliases: p.aliases ?? [] }));
  const region = await loadUserRegion(a.db, a.householdId);
  const id = f._identity?.identity as ({ why?: string; relation?: string } & object) | undefined;
  const input: FinalizeInput = {
    now: a.now.toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 16),
    fields: Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith("_")).map(([k, v]) => [k, { value: v?.value ?? null, quote: v?.quote ?? null }])),
    decision: a.row.decision,
    verified: a.row.verified,
    unknowns: ((a.row as { unknowns?: { what?: string }[] | null }).unknowns ?? []).map((u) => String(u?.what ?? "")).filter(Boolean),
    sources: uniq,
    region: regionFitNote(region),
    chains: shortlist(storeText, chains, 60).map((c) => ({ ...c, id: short("c", c.id) })),
    stores: shortlist(storeText, stores.map((s) => ({ ...s, aliases: s.aliases ?? [] })), 60).map((s) => ({ id: short("s", s.id), chainId: short("c", s.chainId), name: s.name, prefecture: s.prefecture, online: isOnlineStore(s, chainName.get(s.chainId)) })),
    products: shortlist(String(f.product?.value ?? ""), products, 60).map((p) => ({ ...p, id: short("p", p.id) })),
    targets: a.targets.map((t) => ({ ...t, id: short("t", t.id) })),
    previousMatch: id ? `${id.relation ?? ""}: ${id.why ?? ""}` : null,
  };
  return { input, ids };
}
const hostOf = (u: string): string => { try { return new URL(u).host; } catch { return "?"; } };

const restore = (plan: FinalPlan, ids: Map<string, string>): FinalPlan => {
  const r = (x: string | null): string | null => (x ? ids.get(x) ?? null : null);
  return { ...plan, targetId: r(plan.targetId), groupWith: r(plan.groupWith), chain: { ...plan.chain, masterId: r(plan.chain.masterId) }, stores: plan.stores.map((s) => ({ ...s, masterId: r(s.masterId) })), products: plan.products.map((p) => ({ ...p, masterId: r(p.masterId) })) };
};

export type FinalizeOutcome = { status: "plan"; stored: StoredPlan } | { status: "wait"; reason: string } | { status: "record_failed" };

/** 最終判断を1回行い、費用を記録して返す（候補への保存は呼び出し側）。残額が足りない・失敗は wait（次の実行でやり直す） */
export async function finalizeProposal(a: FinalizeArgs & { ai: FinalizeAi; remainingJpy: number; timeoutMs?: number; prev?: StoredPlan }): Promise<FinalizeOutcome> {
  const { input, ids } = await buildFinalizeInput(a);
  if (!input.sources.length) return { status: "wait", reason: "原文が保存されていない" };
  if (a.ai.worstCostJpy(input) > a.remainingJpy) return { status: "wait", reason: "今日の予算の残りが足りない" };
  const t0 = Date.now();
  const r = await runFinalize(a.ai, input, { maxCostJpy: a.remainingJpy, ...(a.timeoutMs ? { timeoutMs: a.timeoutMs } : {}) });
  const cost = Math.round(r.costJpy * 10_000) / 10_000;
  const row = { household_id: a.householdId, job_id: null, candidate_id: a.candidate.id, prompt_version: FINALIZE_VERSION, model_id: a.ai.model.slice(0, 80), status: r.ok ? "accepted" : "error", attempts: Math.max(1, r.calls), cost_jpy: cost, latency_ms: Date.now() - t0, structure_new: "finalize", structure_legacy: null, opportunity_count: null, record: { v: 1, kind: "finalize", at: a.now.toISOString(), ...(r.ok ? { action: r.plan.action, issues: r.issues.length, storeMode: r.plan.storeMode, channel: r.plan.channel } : { failed: true }) } };
  const t = (n: string) => (a.db as unknown as Loose).from(n);
  let ins = (await t("shadow_judgments").insert(row)) as { error: unknown };
  for (let k = 0; k < 2 && ins.error; k++) ins = (await t("shadow_judgments").insert(row)) as { error: unknown };
  if (ins.error) return { status: "record_failed" };
  if (!r.ok) return { status: "wait", reason: "AIの応答が得られなかった" };
  return { status: "plan", stored: { v: FINALIZE_VERSION, proposalId: a.row.id, at: a.now.toISOString(), plan: restore(r.plan, ids), issues: r.issues, seen: a.targets.filter((x) => x.kind === "lottery").map((x) => x.id), runs: (a.prev?.runs ?? 0) + 1, costJpy: Math.round(((a.prev?.costJpy ?? 0) + cost) * 10_000) / 10_000 } };
}

/** 登録案の値に、最終判断の訂正（changes）を重ねる */
export const fieldsWithChanges = (row: Pick<ProposalRowForConfirm, "fields">, plan: FinalPlan): ProposalRowForConfirm["fields"] => ({ ...row.fields, ...Object.fromEntries(plan.changes.map((c) => [c.field, { ...(row.fields[c.field] ?? {}), value: c.value, quote: c.quote }])) });

/** 最終判断 → 登録フォームの値（店舗ごとに独立した抽選なら、店舗の数だけ返す） */
export function inputsFromPlan(row: ProposalRowForConfirm, plan: FinalPlan, data: AppData, now: Date, sourceUrl?: string): LotteryInput[] {
  const pName = (p: FinalPlan["products"][number]): string => (p.masterId ? data.products.find((x) => x.id === p.masterId)?.officialName : null) ?? p.name;
  const chain = plan.chain.masterId ? { id: plan.chain.masterId, name: data.chains.find((c) => c.id === plan.chain.masterId)?.name ?? plan.chain.name } : { id: null, name: plan.chain.name };
  const d = draftFromProposal({ ...row, fields: fieldsWithChanges(row, plan) }, data, now, sourceUrl, { chain: chain.name, store: "", products: plan.products.map((p) => ({ name: pName(p), quantity: p.quantity, unit: p.unit })) });
  const items = plan.products.map((p, i) => ({ product: { id: p.masterId, name: pName(p) }, quantity: p.quantity, unit: p.unit ?? d.input.items[i]?.unit ?? "box" }));
  const receiveMethod = d.input.receiveMethod !== "unknown" ? d.input.receiveMethod : plan.channel === "online" ? "shipping" : plan.channel === "store" ? "store" : plan.channel === "both" ? "either" : "unknown";
  const base = { ...d.input, chain, items, multiMode: plan.multiMode, receiveMethod, unconfirmedFields: (d.input.unconfirmedFields ?? []).filter((x) => x !== "receiveMethod" || receiveMethod === "unknown"), isManaged: false, applications: [] } as LotteryInput;
  const storeOf = (s: FinalPlan["stores"][number]): LotteryInput["store"] => ({ id: s.masterId, name: (s.masterId ? data.stores.find((x) => x.id === s.masterId)?.name : null) ?? s.name, prefecture: s.prefecture }) as LotteryInput["store"];
  if (plan.storeMode === "none") return [{ ...base, store: { id: null, name: "", prefecture: "" }, noStore: true, storeMode: "none", selectableStores: [] }];
  if (plan.storeMode === "select_on_apply") {
    const ph = chain.id ? data.stores.find((s) => s.chainId === chain.id && s.name === SELECT_STORE_PLACEHOLDER) : undefined;
    return [{ ...base, store: { id: ph?.id ?? null, name: SELECT_STORE_PLACEHOLDER, prefecture: "" }, storeMode: "select_on_apply", selectableStores: plan.stores.map((s) => { const x = storeOf(s); return { name: x.name, prefecture: x.prefecture ?? "" }; }).filter((x) => x.name) }];
  }
  return plan.stores.slice(0, 30).map((s) => ({ ...base, store: storeOf(s), storeMode: "fixed" as const, selectableStores: [] }));
}
