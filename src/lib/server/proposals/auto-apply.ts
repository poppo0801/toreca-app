/**
 * 新方式の自動の確定（PHASE_3_NEW_AI_LAUNCH §2）。新AIの登録案（調査・判断・検証・照合を通したもの）を、人の確認なしに実データへ反映する。
 * 有効なのは、判断の主体が新方式（collection_settings.judgment_engine='case'）で、設定の「自動登録」が ON のときだけ。停止: 環境変数 NEW_AI_AUTO=off・PROPOSAL_KILL。
 *
 * 機会（登録案の項目）ごとの扱い（2026-12 再設計）:
 *  - 除外（検証済み）                     → その機会を除外（既存の抽選は変えない）
 *  - 「既存と同じ」（検証済み）で、相手が登録済みの抽選 → 情報源URLを足して結び付け
 *  - それ以外（登録・暫定・未検証・更新・照合の不明・マスターに無い名前など）→ **最終判断（finalize）**: いまのマスター・抽選・候補と原文からAIが決める
 *    （新規に登録・結び付け・更新・除外・候補に残す）。以前の固定の「候補に残す」条件は廃止した。
 * 候補に残すのは: 調査の途中（再開待ち）・最終判断が hold（原文に無い情報）・最終判断の出力の客観的な不整合が直らない・利用者が入力した値と違う更新。
 * 照らす相手（登録済みの抽選）が増えたら、自動で判断し直す（1つの登録案につき最大 MAX_FINALIZE_RUNS 回。費用の暴走防止）。
 * 安全: 候補の排他（貸し出しの列）＋呼び出し側の世帯の排他（shadow_budget_lock）で、別の候補の同時の登録も直列にする。保存の直前に最新の抽選と照らす。
 * 記録は候補の draft.autoApply（項目ごと: 操作・抽選ID・登録案のID・版・時刻・理由）。人の確定の記録（レビューの履歴）には書かない（人の確認を装わない）。
 * 保存の後に記録が失敗しても、次回は「自分の情報源URLを持つ、照合の後に作られた抽選」として見つけ、二重に登録しない。
 * 全ての機会の処理が終わったときだけ候補を処理済みにする（まとめ投稿の他の機会を隠さない）。
 */
import { findDuplicates } from "@/lib/lottery-match";
import type { LotteryInput } from "@/lib/lottery-input";
import type { AppData } from "@/types/domain";
import type { Db } from "@/lib/server/lottery-service";
import { APPLICABLE_PROMPT_VERSIONS } from "@/lib/judgment/xsource/proposal";
import { matchExcludedChain, excludedChainReason, type ExcludedChain } from "@/lib/collector/chain-exclusion";
import { loadDecisionEngine } from "@/lib/server/decision-engine";
import { applyFinalUpdate, groupAutoLotteries } from "./apply-update";
import { claimCandidate, draftFromProposal, type ProposalRowForConfirm } from "./confirm";
import { currentTargets, inputsFromPlan, readPlans, type FinalizeArgs, type FinalizeOutcome, type StoredPlan } from "./finalize-job";
import type { CandidateRow } from "./generate";

type Env = Record<string, string | undefined>;
type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface AutoItemState {
  action: "created" | "linked" | "updated" | "excluded";
  lotteryId?: string;
  /** 店舗ごとに独立した抽選として登録したとき（2件以上） */
  lotteryIds?: string[];
  proposalId: string;
  version: number;
  at: string;
  reason?: string;
}

export interface AutoApplyDeps {
  db: Db;
  householdId: string;
  env?: Env;
  now?: () => Date;
  loadData: (db: Db, householdId: string) => Promise<AppData>;
  /** 既存の登録の経路で保存する（呼び出し側が saveLottery を渡す） */
  save: (db: Db, householdId: string, input: LotteryInput) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  appendSource: (db: Db, lotteryId: string, url: string) => Promise<boolean>;
  /** 最終判断（AI）。無ければ、最終判断が要る機会は待つ（次の実行で判断する） */
  finalize?: (a: FinalizeArgs & { prev?: StoredPlan }) => Promise<FinalizeOutcome>;
  loadExcludedChains?: (db: Db, householdId: string) => Promise<ExcludedChain[]>;
}

export type AutoApplyResult = { ran: false; reason: string } | { ran: true; created: string[]; linked: string[]; updated: string[]; excluded: number; held: { item: number; why: string }[]; finalized: "auto_registered" | "duplicate" | "excluded" | null };

/** 1つの登録案について最終判断をやり直す上限（照らす相手が増えたとき。費用の暴走防止） */
export const MAX_FINALIZE_RUNS = 3;
/** 候補の処理結果として抽選を持つ操作 */
export const hasLottery = (s: Pick<AutoItemState, "action"> | undefined): boolean => !!s && (s.action === "created" || s.action === "linked" || s.action === "updated");

type Row = ProposalRowForConfirm & { unknowns?: { what?: string }[] | null; item_no: number; prompt_version: string | null; end_reason: string | null; held_reasons: string[] | null };
const INTERRUPTED_ENDS = new Set(["limit_time", "limit_cost", "limit_calls", "agent_failed"]);
/** generate.ts storedRowInterrupted と同じ基準（重いモジュールを読み込まないために複製。基準を変えるときは両方） */
const interrupted = (r: Pick<Row, "decision" | "verified" | "end_reason" | "held_reasons">): boolean => r.decision === "none" || (r.held_reasons ?? []).some((x) => x.startsWith("budget_") || x === "judge_failed") || (INTERRUPTED_ENDS.has(r.end_reason ?? "") && !(r.verified && (r.decision === "register" || r.decision === "exclude")));

export async function newAiAutoAllowed(db: Db, householdId: string, env: Env = process.env): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (env.NEW_AI_AUTO === "off") return { ok: false, reason: "env_off" };
  if (["on", "1", "yes"].includes(env.PROPOSAL_KILL ?? "")) return { ok: false, reason: "killed" };
  const e = await loadDecisionEngine(db, householdId);
  if (e.engine !== "new") return { ok: false, reason: `engine_${e.engine}` };
  if (!e.autoRegister) return { ok: false, reason: "auto_register_off" };
  return { ok: true };
}

/** 同じ登録案の組（ID・版）で評価済みか。待ちのある候補（別の候補の登録を待つ）は毎回見直す */
const signatureOf = (rows: readonly Pick<Row, "id" | "version">[]): string => rows.map((r) => `${r.id}:${r.version}`).sort().join(",");

export async function autoApplyCandidate(deps: AutoApplyDeps, candidateId: string): Promise<AutoApplyResult> {
  const { db, householdId } = deps;
  const t = (n: string) => (db as unknown as Loose).from(n);
  const now = deps.now ?? (() => new Date());
  const gate = await newAiAutoAllowed(db, householdId, deps.env);
  if (!gate.ok) return { ran: false, reason: gate.reason };

  const rows = ((await t("registration_proposals").select("id,candidate_id,proposal_key,version,decision,verified,superseded_at,fields,source_urls,pages,apply_unit,judged_at,item_no,prompt_version,end_reason,held_reasons,unknowns").eq("household_id", householdId).eq("candidate_id", candidateId).eq("mode", "real").is("superseded_at", null).order("item_no").limit(60)) as { data: Row[] | null }).data ?? [];
  if (!rows.length) return { ran: false, reason: "no_proposals" };
  if (rows.some((r) => !APPLICABLE_PROMPT_VERSIONS.has(r.prompt_version ?? ""))) return { ran: false, reason: "old_version" }; // 照合・検証の前提が違う古い版は使わない
  // 登録案・登録済みの抽選のどちらも変わっていなければ見直さない（変わったら、判断し直す必要があるかを確かめる）
  const newest = (await t("lotteries").select("created_at").eq("household_id", householdId).order("created_at", { ascending: false }).limit(1)) as { data: { created_at: string }[] | null };
  const sig = `${signatureOf(rows)}|${newest.data?.[0]?.created_at ?? ""}`;
  const pre = (await t("collection_candidates").select("status,draft").eq("household_id", householdId).eq("id", candidateId).maybeSingle()) as { data: { status: string; draft: Record<string, unknown> | null } | null };
  if (!pre.data || pre.data.status !== "pending") return { ran: false, reason: "not_pending" };
  const prevCheck = (pre.data.draft as { autoApplyCheck?: { sig?: string; waiting?: boolean } } | null)?.autoApplyCheck;
  if (prevCheck?.sig === sig && !prevCheck.waiting) return { ran: false, reason: "unchanged" };

  const release = await claimCandidate(db, householdId, candidateId, "new-ai-auto");
  if (!release) return { ran: false, reason: "candidate_locked" };
  try {
    const cr = (await t("collection_candidates").select("id,status,lottery_id,source_url,title,draft,x_post_id,last_good").eq("household_id", householdId).eq("id", candidateId).maybeSingle()) as { data: { status: string; lottery_id: string | null; source_url: string | null; title: string | null; draft: Record<string, unknown> | null } & CandidateRow | null };
    const cand = cr.data;
    if (!cand || cand.status !== "pending") return { ran: false, reason: "not_pending" };
    const draft0 = (cand.draft ?? {}) as Record<string, unknown> & { autoApply?: Record<string, AutoItemState> };
    const states: Record<string, AutoItemState> = { ...(draft0.autoApply ?? {}) };
    const plans: Record<string, StoredPlan> = { ...readPlans(draft0) };
    // 人がすでに確定した項目（人の確定の記録）は、自動では触れない
    const human = new Set((((await t("registration_proposal_reviews").select("proposal_key,note").eq("household_id", householdId).in("proposal_key", rows.map((r) => r.proposal_key))) as { data: { proposal_key: string; note: string | null }[] | null }).data ?? []).filter((x) => /^人が確定して/.test(x.note ?? "")).map((x) => x.proposal_key));
    const persist = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
      const r = (await t("collection_candidates").update({ draft: { ...draft0, autoApply: states, finalPlans: plans, ...extra } }).eq("household_id", householdId).eq("id", candidateId)) as { error: unknown };
      return !r.error;
    };
    const out = { created: [] as string[], linked: [] as string[], updated: [] as string[], excluded: 0, held: [] as { item: number; why: string }[] };
    let data: AppData | null = null;
    let excludedChains: ExcludedChain[] | null = null;
    let waiting = false;
    const nowIso = () => now().toISOString();
    const record = async (r: Row, s: Omit<AutoItemState, "proposalId" | "version" | "at">): Promise<void> => {
      states[r.proposal_key] = { ...s, proposalId: r.id, version: r.version, at: nowIso() };
      if (s.action === "created" && s.lotteryId) out.created.push(...(s.lotteryIds ?? [s.lotteryId]));
      else if (s.action === "linked" && s.lotteryId) out.linked.push(s.lotteryId);
      else if (s.action === "updated" && s.lotteryId) out.updated.push(s.lotteryId);
      else out.excluded++;
      if (!(await persist())) throw new Error("record_failed");
    };
    const hold = (r: Row, why: string): void => {
      out.held.push({ item: r.item_no, why });
    };

    // 調査の続き（再開待ち）が残る候補: まだ決まっていない機会は、調査が終わってから最終判断する（途中の材料で費用を使わない）
    const resume = ((await t("shadow_jobs").select("id").eq("household_id", householdId).eq("candidate_id", candidateId).eq("status", "queued").eq("last_error", "resume").limit(1)) as { data: unknown[] | null }).data ?? [];
    for (const r of rows) {
      if (human.has(r.proposal_key)) continue;
      const done = states[r.proposal_key];
      if (done && done.proposalId === r.id) continue;
      if (interrupted(r)) { hold(r, "調査が未完了（時間・予算・中断）"); continue; }
      if (r.decision === "exclude" && r.verified) {
        await record(r, { action: "excluded", reason: String(r.fields.exclude_reason?.value ?? "").slice(0, 200) || "新方式の判断で除外" });
        continue;
      }
      const addSources = async (lotteryId: string): Promise<void> => {
        for (const u of [cand.source_url, ...(r.source_urls ?? [])].filter((x): x is string => !!x).slice(0, 3)) await deps.appendSource(db, lotteryId, u);
      };
      const id = r.fields._identity?.identity;
      // 調査時の照合で「既存と同じ」（検証済み）: 相手が登録済みの抽選なら結び付ける（AIは呼ばない）
      if (r.decision === "register" && r.verified && id?.relation === "same" && id.verified && !id.pending && id.targetId) {
        const target = id.targetId.startsWith("p:") ? await lotteryOfProposal(db, householdId, id.targetId.slice(2)) : id.targetId;
        const lot = target ? ((await t("lotteries").select("id").eq("household_id", householdId).eq("id", target).maybeSingle()) as { data: { id: string } | null }).data : null;
        if (lot) { await addSources(lot.id); await record(r, { action: "linked", lotteryId: lot.id }); continue; }
        // 相手がまだ登録されていない候補・除外された候補だった: 最終判断で扱う（以前は登録を待ち続けていた）
      }

      if (resume.length && !(r.verified && r.decision === "register")) { waiting = true; hold(r, "追加の調査中"); continue; }

      // 最終判断
      data ??= await deps.loadData(db, householdId);
      // 既存の重複検出で「同じ可能性が高い」抽選は、必ずAIに見せる（見せるだけ。結論は出さない）
      const likely = (x: Row): string[] => { try { return findDuplicates(draftFromProposal(x, data!, now(), cand.source_url ?? undefined).input, data!.lotteries, cand.source_url ?? undefined, data!, { now: now() }).filter((d) => d.level === "high").map((d) => d.lotteryId).slice(0, 12); } catch { return []; } };
      const targets = await currentTargets(db, householdId, r, { now: now(), sourceUrl: cand.source_url, doneKeys: new Set(Object.keys(states).filter((k) => states[k]?.proposalId === rows.find((x) => x.proposal_key === k)?.id)), include: [...new Set([...(plans[r.proposal_key]?.also ?? []), ...likely(r)])] });
      if (!targets) { waiting = true; hold(r, "登録済みの抽選を読み取れない（次の実行でやり直す）"); continue; }
      let sp: StoredPlan | undefined = plans[r.proposal_key]?.proposalId === r.id ? plans[r.proposal_key] : undefined;
      const unseen = sp ? targets.filter((x) => x.kind === "lottery" && !sp!.seen.includes(x.id)) : [];
      // 前回の保存の記録だけが失われた（自分の情報源URLを持ち、この判断の後に作られた抽選）: 二重に登録しない
      const ownOf = (input: LotteryInput) => data!.lotteries.find((l) => !!cand.source_url && (l.sourceUrls ?? []).includes(cand.source_url) && (l.createdAt ?? "") > (sp?.at ?? r.judged_at ?? "9") && l.chainId === input.chain.id && (l.storeId ?? null) === (input.store.id ?? null) && !Object.values(states).some((s) => s.lotteryId === l.id || s.lotteryIds?.includes(l.id)));
      if (sp && unseen.length && sp.plan.action === "create" && !sp.issues.length && inputsFromPlan(r, sp.plan, data, now(), cand.source_url ?? undefined).every((i) => ownOf(i))) { /* 前回の保存の続き（下の登録で記録を補完） */ }
      else if (!sp || ((unseen.length || sp.rerun) && sp.runs < MAX_FINALIZE_RUNS)) {
        if (!deps.finalize) { waiting = true; hold(r, "登録内容の確定待ち"); continue; }
        const f = await deps.finalize({ db, householdId, row: r, candidate: { id: candidateId, x_post_id: cand.x_post_id ?? null, source_url: cand.source_url, last_good: cand.last_good, draft: cand.draft }, targets, data, now: now(), ...(sp ? { prev: sp } : {}) });
        if (f.status === "record_failed") throw new Error("finalize_record_failed");
        if (f.status === "wait") { waiting = true; hold(r, `登録内容の確定待ち（${f.reason}）`); continue; }
        sp = plans[r.proposal_key] = f.stored;
        if (!(await persist())) throw new Error("record_failed");
      } else if ((unseen.length && sp.plan.action === "create") || sp.rerun) { hold(r, "似た抽選が続けて登録されたため、同じ抽選か確認が必要です"); continue; }
      const plan = sp.plan;
      if (sp.issues.length) { hold(r, `判断の根拠を確認できない: ${sp.issues[0]}`.slice(0, 120)); continue; }
      if (plan.action === "hold") { hold(r, (plan.missing || plan.reason || "情報が足りない").slice(0, 120)); continue; }
      if (plan.action === "exclude") { await record(r, { action: "excluded", reason: plan.reason.slice(0, 200) }); continue; }
      if (plan.action === "link" || plan.action === "update") {
        const lot = ((await t("lotteries").select("id,archived_at").eq("household_id", householdId).eq("id", plan.targetId).maybeSingle()) as { data: { id: string; archived_at: string | null } | null }).data;
        if (!lot) { waiting = true; plans[r.proposal_key] = { ...sp, rerun: true }; hold(r, "照合した抽選が無くなったため判断し直します"); continue; }
        // 利用者が一覧から隠した抽選は、更新も再登録もしない（結び付けだけ）
        if (plan.action === "link" || lot.archived_at) { if (!lot.archived_at) await addSources(lot.id); await record(r, { action: "linked", lotteryId: lot.id, reason: plan.reason.slice(0, 200) }); continue; }
        const u = await applyFinalUpdate(db, lot.id, plan, { sourceUrl: cand.source_url ?? r.source_urls?.[0] ?? "", now: now(), appendSource: deps.appendSource });
        if (!u.ok) { waiting = true; hold(r, u.error); continue; }
        await addSources(lot.id);
        if (u.kept.length) { hold(r, `登録済みの抽選と違う値があります: ${u.kept.slice(0, 2).join("・")}`.slice(0, 160)); continue; }
        await record(r, { action: u.applied.length ? "updated" : "linked", lotteryId: lot.id, reason: (u.applied.join("・") || plan.reason).slice(0, 200) });
        data = null;
        continue;
      }

      // 新規に登録（店舗ごとに独立した抽選なら、店舗の数だけ登録してまとめる）
      excludedChains ??= deps.loadExcludedChains ? await deps.loadExcludedChains(db, householdId).catch(() => []) : [];
      const exChain = matchExcludedChain(excludedChains, { chainId: plan.chain.masterId, chainName: plan.chain.name, texts: [cand.title], textMode: "unresolved" });
      if (exChain) { await record(r, { action: "excluded", reason: excludedChainReason(exChain).slice(0, 200) }); continue; }
      const urls = [...new Set([...(cand.source_url ? [cand.source_url] : []), ...(r.source_urls ?? [])])].slice(0, 10);
      const ids: string[] = [];
      let failed: string | null = null;
      for (const i0 of inputsFromPlan(r, plan, data, now(), cand.source_url ?? undefined)) {
        const input: LotteryInput = { ...i0, sourceUrls: urls };
        const own = ownOf(input);
        if (own) { ids.push(own.id); continue; }
        // 保存の直前: 最終判断が見ていない、同じ抽選の可能性が高いもの（判断の後に増えたもの）があれば、登録せず判断し直す
        const dup = findDuplicates(input, data.lotteries, urls[0], data, { now: now() }).find((d) => d.level === "high" && !sp!.seen.includes(d.lotteryId) && !ids.includes(d.lotteryId) && !out.created.includes(d.lotteryId));
        if (dup && sp.runs < MAX_FINALIZE_RUNS) { failed = "似た抽選が登録されたため判断し直します"; plans[r.proposal_key] = { ...sp, rerun: true, also: [...(sp.also ?? []), dup.lotteryId] }; break; }
        if (dup) { failed = "似た抽選が登録済みのため、同じ抽選か確認が必要です"; break; }
        const saved = await deps.save(db, householdId, input);
        if (!saved.ok) { failed = `保存に失敗: ${saved.error}`; break; }
        ids.push(saved.id);
      }
      if (ids.length) data = await deps.loadData(db, householdId); // 次の機会・次の候補が、この登録を見る
      if (failed) { waiting = true; hold(r, failed.slice(0, 120)); continue; } // 保存できた店舗は、次の実行で自分の登録として見つける
      const group = [...new Set([...ids, ...(plan.groupWith ? [plan.groupWith] : [])])];
      if (group.length > 1) await groupAutoLotteries(db, householdId, group, { reason: plan.reason.slice(0, 200), by: "new_ai" });
      await record(r, { action: "created", lotteryId: ids[0], ...(ids.length > 1 ? { lotteryIds: ids } : {}), reason: plan.reason.slice(0, 200) });
    }

    // 全ての機会が処理済み（自動・人）なら候補を処理済みにする
    const allDone = rows.every((r) => human.has(r.proposal_key) || states[r.proposal_key]?.proposalId === r.id);
    const st = Object.values(states);
    const created = st.filter((s) => s.action === "created");
    const linked = st.filter((s) => s.action === "linked" || s.action === "updated");
    const updated = st.filter((s) => s.action === "updated");
    const summary = `新方式（AI）: 登録${created.length}・${updated.length ? `更新${updated.length}・` : ""}結び付け${linked.length - updated.length}・除外${st.filter((s) => s.action === "excluded").length}`;
    let finalized: "auto_registered" | "duplicate" | "excluded" | null = null;
    if (allDone) {
      finalized = created.length ? "auto_registered" : linked.length ? "duplicate" : "excluded";
      const reasons = finalized === "excluded" ? [`新方式（AI）の判断で除外: ${st.map((s) => s.reason).filter(Boolean).slice(0, 2).join("／") || "対象外"}`] : [`${summary}（自動。人の確認なし）`];
      const at = nowIso();
      await t("collection_candidates").update({ status: finalized, job_state: finalized === "excluded" ? "skipped" : "completed", reasons, resolved_at: at, completed_at: at, draft: { ...draft0, autoApply: states, finalPlans: plans, autoApplyCheck: { sig, waiting: false, at } } }).eq("household_id", householdId).eq("id", candidateId).eq("status", "pending");
      const first = created[0]?.lotteryId ?? linked[0]?.lotteryId;
      if (first) await t("collection_candidates").update({ lottery_id: first }).eq("household_id", householdId).eq("id", candidateId);
    } else {
      const why = [...new Set(out.held.map((h) => h.why))].slice(0, 3).join("／");
      await t("collection_candidates").update({ job_state: "review", reasons: [why || `${summary}・未確定`] }).eq("household_id", householdId).eq("id", candidateId);
      await persist({ autoApplyCheck: { sig, waiting, at: nowIso() } });
    }
    return { ran: true, ...out, finalized };
  } finally {
    await release();
  }
}

/** 別の候補の登録案（proposal_key。以前は行のIDとして探しており、必ず見つからなかった）が、自動・人のどちらかで登録・結び付けられた抽選のID */
async function lotteryOfProposal(db: Db, householdId: string, proposalKey: string): Promise<string | null> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const p = (await t("registration_proposals").select("candidate_id,proposal_key").eq("household_id", householdId).eq("proposal_key", proposalKey).is("superseded_at", null).limit(1).maybeSingle()) as { data: { candidate_id: string; proposal_key: string } | null };
  if (!p.data) return null;
  const c = (await t("collection_candidates").select("draft").eq("household_id", householdId).eq("id", p.data.candidate_id).maybeSingle()) as { data: { draft: { autoApply?: Record<string, AutoItemState> } | null } | null };
  const s = c.data?.draft?.autoApply?.[p.data.proposal_key];
  if (s?.lotteryId && hasLottery(s)) return s.lotteryId;
  const rv = (await t("registration_proposal_reviews").select("note").eq("household_id", householdId).eq("proposal_key", p.data.proposal_key)) as { data: { note: string | null }[] | null };
  for (const x of rv.data ?? []) {
    const m = /^人が確定して(?:新規に登録|既存に結び付け): ([0-9a-f-]{36})/.exec(x.note ?? "");
    if (m) return m[1];
  }
  return null;
}

/** 照合・判断が済んでいて、まだ反映していない候補を探して反映する（ワーカーの各実行の最初。最終判断が要るものだけAIを呼ぶ） */
export async function autoApplySweep(deps: AutoApplyDeps, limit = 8): Promise<{ checked: number; applied: number }> {
  const t = (n: string) => (deps.db as unknown as Loose).from(n);
  const gate = await newAiAutoAllowed(deps.db, deps.householdId, deps.env);
  if (!gate.ok) return { checked: 0, applied: 0 };
  const since = new Date((deps.now ?? (() => new Date()))().getTime() - 21 * 86_400_000).toISOString();
  const ps = ((await t("registration_proposals").select("candidate_id").eq("household_id", deps.householdId).eq("mode", "real").is("superseded_at", null).in("prompt_version", [...APPLICABLE_PROMPT_VERSIONS]).gte("judged_at", since).order("judged_at", { ascending: false }).limit(300)) as { data: { candidate_id: string }[] | null }).data ?? [];
  const ids = [...new Set(ps.map((x) => x.candidate_id))];
  if (!ids.length) return { checked: 0, applied: 0 };
  const pend = ((await t("collection_candidates").select("id").eq("household_id", deps.householdId).eq("status", "pending").in("id", ids.slice(0, 200))) as { data: { id: string }[] | null }).data ?? [];
  let checked = 0;
  let applied = 0;
  for (const c of pend) {
    if (checked >= limit) break;
    const r = await autoApplyCandidate(deps, c.id).catch((e) => { if (e instanceof Error && e.message === "finalize_record_failed") throw e; return { ran: false as const, reason: "error" }; });
    if (r.ran) {
      checked++;
      if (r.created.length || r.linked.length || r.updated.length || r.excluded) applied++;
    }
  }
  return { checked, applied };
}
