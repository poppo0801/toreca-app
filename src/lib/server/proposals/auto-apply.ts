/**
 * 新方式の自動の確定（PHASE_3_NEW_AI_LAUNCH §2）。新AIの登録案（調査・判断・検証・照合を通したもの）を、人の確認なしに実データへ反映する。
 * 有効なのは、判断の主体が新方式（collection_settings.judgment_engine='case'）で、設定の「自動登録」が ON のときだけ。停止: 環境変数 NEW_AI_AUTO=off・PROPOSAL_KILL。
 *
 * 機会（登録案の項目）ごとに、AIの判断をそのまま使う（旧方式の固定の判定で意味を上書きしない）:
 *  - 除外（検証済み）           → その機会を除外として記録（既存の抽選は非表示にしない）
 *  - 登録（検証済み）＋照合「既存と同じ」（検証済み・登録済みの抽選） → 新規カードを作らず、既存の抽選へ情報源URLを足して結び付ける（確定値は変えない）
 *  - 登録（検証済み）＋照合「独立」「同じ企画の別の機会」 → 既存の登録の経路（saveLottery）で新規に登録
 * 候補に残すもの（理由を記録。人が「抽選候補」で判断できる）:
 *  未完了（時間・予算・中断）・未検証・暫定・照合が未了・照合「既存の更新」（既存の確定値の変更は自動でしない）・照合「不明」・
 *  照合先が別の候補の登録案で、その候補がまだ登録されていない（登録後に結び付ける）・系列/商品が登録済みのマスターに無い（表記ゆれで仮のマスターを増やさない）・
 *  照合の後に、似た抽選（既存の重複検出の high）が新たに登録された（照合をやり直すまで登録しない）。
 * 安全: 候補の排他（貸し出しの列）＋呼び出し側の世帯の排他（shadow_budget_lock）で、別の候補の同時の登録も直列にする。保存の直前に最新の抽選と照らす。
 * 記録は候補の draft.autoApply（項目ごと: 操作・抽選ID・登録案のID・版・時刻・理由）。人の確定の記録（レビューの履歴）には書かない（人の確認を装わない）。
 * 保存の後に記録が失敗しても、次回は「自分の情報源URLを持つ、照合の後に作られた抽選」として見つけ、二重に登録しない。
 * 全ての機会の処理が終わったときだけ候補を処理済みにする（まとめ投稿の他の機会を隠さない）。
 */
import { findDuplicates } from "@/lib/lottery-match";
import type { LotteryInput } from "@/lib/lottery-input";
import type { AppData } from "@/types/domain";
import type { Db } from "@/lib/server/lottery-service";
import { PROPOSAL_PROMPT_VERSION } from "@/lib/judgment/xsource/proposal";
import { matchExcludedChain, excludedChainReason, type ExcludedChain } from "@/lib/collector/chain-exclusion";
import { loadDecisionEngine } from "@/lib/server/decision-engine";
import { claimCandidate, draftFromProposal, type ProposalRowForConfirm } from "./confirm";

type Env = Record<string, string | undefined>;
type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface AutoItemState {
  action: "created" | "linked" | "excluded";
  lotteryId?: string;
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
  loadExcludedChains?: (db: Db, householdId: string) => Promise<ExcludedChain[]>;
}

export type AutoApplyResult = { ran: false; reason: string } | { ran: true; created: string[]; linked: string[]; excluded: number; held: { item: number; why: string }[]; finalized: "auto_registered" | "duplicate" | "excluded" | null };

type Row = ProposalRowForConfirm & { item_no: number; prompt_version: string | null; end_reason: string | null; held_reasons: string[] | null };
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

  const rows = ((await t("registration_proposals").select("id,candidate_id,proposal_key,version,decision,verified,superseded_at,fields,source_urls,pages,apply_unit,judged_at,item_no,prompt_version,end_reason,held_reasons").eq("household_id", householdId).eq("candidate_id", candidateId).eq("mode", "real").is("superseded_at", null).order("item_no").limit(60)) as { data: Row[] | null }).data ?? [];
  if (!rows.length) return { ran: false, reason: "no_proposals" };
  if (rows.some((r) => r.prompt_version !== PROPOSAL_PROMPT_VERSION)) return { ran: false, reason: "old_version" }; // 古い版（照合なし）は使わない。再評価を待つ
  const sig = signatureOf(rows);
  const pre = (await t("collection_candidates").select("status,draft").eq("household_id", householdId).eq("id", candidateId).maybeSingle()) as { data: { status: string; draft: Record<string, unknown> | null } | null };
  if (!pre.data || pre.data.status !== "pending") return { ran: false, reason: "not_pending" };
  const prevCheck = (pre.data.draft as { autoApplyCheck?: { sig?: string; waiting?: boolean } } | null)?.autoApplyCheck;
  if (prevCheck?.sig === sig && !prevCheck.waiting) return { ran: false, reason: "unchanged" };

  const release = await claimCandidate(db, householdId, candidateId, "new-ai-auto");
  if (!release) return { ran: false, reason: "candidate_locked" };
  try {
    const cr = (await t("collection_candidates").select("status,lottery_id,source_url,title,draft").eq("household_id", householdId).eq("id", candidateId).maybeSingle()) as { data: { status: string; lottery_id: string | null; source_url: string | null; title: string | null; draft: Record<string, unknown> | null } | null };
    const cand = cr.data;
    if (!cand || cand.status !== "pending") return { ran: false, reason: "not_pending" };
    const draft0 = (cand.draft ?? {}) as Record<string, unknown> & { autoApply?: Record<string, AutoItemState> };
    const states: Record<string, AutoItemState> = { ...(draft0.autoApply ?? {}) };
    // 人がすでに確定した項目（人の確定の記録）は、自動では触れない
    const human = new Set((((await t("registration_proposal_reviews").select("proposal_key,note").eq("household_id", householdId).in("proposal_key", rows.map((r) => r.proposal_key))) as { data: { proposal_key: string; note: string | null }[] | null }).data ?? []).filter((x) => /^人が確定して/.test(x.note ?? "")).map((x) => x.proposal_key));
    const persist = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
      const r = (await t("collection_candidates").update({ draft: { ...draft0, autoApply: states, ...extra } }).eq("household_id", householdId).eq("id", candidateId)) as { error: unknown };
      return !r.error;
    };
    const out = { created: [] as string[], linked: [] as string[], excluded: 0, held: [] as { item: number; why: string }[] };
    let data: AppData | null = null;
    let excludedChains: ExcludedChain[] | null = null;
    let waiting = false;
    const nowIso = () => now().toISOString();
    const record = async (r: Row, s: Omit<AutoItemState, "proposalId" | "version" | "at">): Promise<void> => {
      states[r.proposal_key] = { ...s, proposalId: r.id, version: r.version, at: nowIso() };
      if (s.action === "created" && s.lotteryId) out.created.push(s.lotteryId);
      else if (s.action === "linked" && s.lotteryId) out.linked.push(s.lotteryId);
      else out.excluded++;
      if (!(await persist())) throw new Error("record_failed");
    };
    const hold = (r: Row, why: string): void => {
      out.held.push({ item: r.item_no, why });
    };

    for (const r of rows) {
      if (human.has(r.proposal_key)) continue;
      const done = states[r.proposal_key];
      if (done && done.proposalId === r.id) continue;
      if (interrupted(r)) { hold(r, "調査が未完了（時間・予算・中断）"); continue; }
      if (!r.verified) { hold(r, "判断の根拠が未検証"); continue; }
      if (r.decision === "exclude") {
        await record(r, { action: "excluded", reason: String(r.fields.exclude_reason?.value ?? "").slice(0, 200) || "新方式の判断で除外" });
        continue;
      }
      if (r.decision !== "register") { hold(r, "暫定の判断"); continue; }
      const id = r.fields._identity?.identity;
      if (!id || id.pending) { hold(r, "既存の登録との照合が未了"); continue; }
      if (id.relation === "same") {
        if (!id.verified || !id.targetId) { hold(r, "「既存と同じ」の根拠が未確認"); continue; }
        let target: string | null = id.targetId;
        if (target.startsWith("p:")) {
          // 照合先が別の候補の登録案: その候補が登録・結び付けられていれば、その抽選へ。まだなら待つ（別の候補の登録の後に見直す）
          target = await lotteryOfProposal(db, householdId, target.slice(2));
          if (!target) { waiting = true; hold(r, "照合先の候補がまだ登録されていない"); continue; }
        }
        const lot = (await t("lotteries").select("id,archived_at").eq("household_id", householdId).eq("id", target).maybeSingle()) as { data: { id: string; archived_at: string | null } | null };
        if (!lot.data || lot.data.archived_at) { hold(r, "照合先の抽選が見つからない・非表示"); continue; }
        for (const u of [cand.source_url, ...(r.source_urls ?? [])].filter((x): x is string => !!x).slice(0, 3)) await deps.appendSource(db, target, u);
        await record(r, { action: "linked", lotteryId: target });
        continue;
      }
      if (id.relation === "update") { hold(r, "既存の抽選の更新・補足（確定値の変更は人が判断）"); continue; }
      if (id.relation !== "independent" && id.relation !== "same_campaign_other") { hold(r, "照合の結果が不明"); continue; }

      // 新規に登録
      data ??= await deps.loadData(db, householdId);
      const dr = draftFromProposal(r, data, now(), cand.source_url ?? undefined);
      excludedChains ??= deps.loadExcludedChains ? await deps.loadExcludedChains(db, householdId).catch(() => []) : [];
      const exChain = matchExcludedChain(excludedChains, { chainId: dr.input.chain.id, chainName: dr.input.chain.name, texts: [cand.title], textMode: "unresolved" });
      if (exChain) { await record(r, { action: "excluded", reason: excludedChainReason(exChain).slice(0, 200) }); continue; }
      if (!dr.input.chain.id) { hold(r, `系列「${dr.input.chain.name || "不明"}」が登録済みの系列に無い`); continue; }
      if (!dr.input.items.length || dr.input.items.some((i) => !i.product.id)) { hold(r, "商品が登録済みの商品に無い"); continue; }
      const urls = [...new Set([...(cand.source_url ? [cand.source_url] : []), ...(r.source_urls ?? [])])].slice(0, 10);
      const input: LotteryInput = { ...dr.input, sourceUrls: urls, isManaged: false, applications: [] } as LotteryInput;
      // 保存の直前の確認（AIは呼ばない）: 照合の後に作られた、同じ抽選の可能性が高いもの（既存の重複検出 high）
      const known = new Set((id.candidates ?? []).map((x) => x.id));
      const since = r.judged_at ?? "";
      const dups = findDuplicates(input, data.lotteries, urls[0], data, { now: now() }).filter((d) => d.level === "high" && !known.has(d.lotteryId));
      const fresh = dups.map((d) => data!.lotteries.find((l) => l.id === d.lotteryId)).filter((l): l is NonNullable<typeof l> => !!l && (!since || (l.createdAt ?? "") > since));
      const own = fresh.find((l) => cand.source_url && (l.sourceUrls ?? []).includes(cand.source_url));
      if (own) { await record(r, { action: "created", lotteryId: own.id, reason: "前回の保存の記録を補完" }); continue; }
      if (fresh.length) { hold(r, "照合の後に似た抽選が登録された（照合のやり直しが必要）"); continue; }
      const saved = await deps.save(db, householdId, input);
      if (!saved.ok) { waiting = true; hold(r, `保存に失敗: ${saved.error}`.slice(0, 120)); continue; } // 次の実行でやり直す
      await record(r, { action: "created", lotteryId: saved.id });
      data = await deps.loadData(db, householdId); // 同じ候補の次の機会・次の候補が、この登録を見る
    }

    // 全ての機会が処理済み（自動・人）なら候補を処理済みにする
    const allDone = rows.every((r) => human.has(r.proposal_key) || states[r.proposal_key]?.proposalId === r.id);
    const st = Object.values(states);
    const created = st.filter((s) => s.action === "created");
    const linked = st.filter((s) => s.action === "linked");
    const summary = `新方式（AI）: 登録${created.length}・結び付け${linked.length}・除外${st.filter((s) => s.action === "excluded").length}`;
    let finalized: "auto_registered" | "duplicate" | "excluded" | null = null;
    if (allDone) {
      finalized = created.length ? "auto_registered" : linked.length ? "duplicate" : "excluded";
      const reasons = finalized === "excluded" ? [`新方式（AI）の判断で除外: ${st.map((s) => s.reason).filter(Boolean).slice(0, 2).join("／") || "対象外"}`] : [`${summary}（自動。人の確認なし）`];
      const at = nowIso();
      await t("collection_candidates").update({ status: finalized, job_state: finalized === "excluded" ? "skipped" : "completed", reasons, resolved_at: at, completed_at: at, draft: { ...draft0, autoApply: states, autoApplyCheck: { sig, waiting: false, at } } }).eq("household_id", householdId).eq("id", candidateId).eq("status", "pending");
      const first = created[0]?.lotteryId ?? linked[0]?.lotteryId;
      if (first) await t("collection_candidates").update({ lottery_id: first }).eq("household_id", householdId).eq("id", candidateId).is("lottery_id", null);
    } else {
      const why = [...new Set(out.held.map((h) => h.why))].slice(0, 3).join("／");
      await t("collection_candidates").update({ job_state: "review", reasons: [`${summary}・未確定${out.held.length}（${why}）`] }).eq("household_id", householdId).eq("id", candidateId);
      await persist({ autoApplyCheck: { sig, waiting, at: nowIso() } });
    }
    return { ran: true, ...out, finalized };
  } finally {
    await release();
  }
}

/** 別の候補の登録案（ID）が、自動・人のどちらかで登録・結び付けられた抽選のID */
async function lotteryOfProposal(db: Db, householdId: string, proposalId: string): Promise<string | null> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  const p = (await t("registration_proposals").select("candidate_id,proposal_key").eq("household_id", householdId).eq("id", proposalId).maybeSingle()) as { data: { candidate_id: string; proposal_key: string } | null };
  if (!p.data) return null;
  const c = (await t("collection_candidates").select("draft").eq("household_id", householdId).eq("id", p.data.candidate_id).maybeSingle()) as { data: { draft: { autoApply?: Record<string, AutoItemState> } | null } | null };
  const s = c.data?.draft?.autoApply?.[p.data.proposal_key];
  if (s?.lotteryId && (s.action === "created" || s.action === "linked")) return s.lotteryId;
  const rv = (await t("registration_proposal_reviews").select("note").eq("household_id", householdId).eq("proposal_key", p.data.proposal_key)) as { data: { note: string | null }[] | null };
  for (const x of rv.data ?? []) {
    const m = /^人が確定して(?:新規に登録|既存に結び付け): ([0-9a-f-]{36})/.exec(x.note ?? "");
    if (m) return m[1];
  }
  return null;
}

/** 照合・判断が済んでいて、まだ反映していない候補を探して反映する（ワーカーの各実行の最初。AIは呼ばない） */
export async function autoApplySweep(deps: AutoApplyDeps, limit = 8): Promise<{ checked: number; applied: number }> {
  const t = (n: string) => (deps.db as unknown as Loose).from(n);
  const gate = await newAiAutoAllowed(deps.db, deps.householdId, deps.env);
  if (!gate.ok) return { checked: 0, applied: 0 };
  const since = new Date((deps.now ?? (() => new Date()))().getTime() - 21 * 86_400_000).toISOString();
  const ps = ((await t("registration_proposals").select("candidate_id").eq("household_id", deps.householdId).eq("mode", "real").is("superseded_at", null).eq("prompt_version", PROPOSAL_PROMPT_VERSION).gte("judged_at", since).order("judged_at", { ascending: false }).limit(300)) as { data: { candidate_id: string }[] | null }).data ?? [];
  const ids = [...new Set(ps.map((x) => x.candidate_id))];
  if (!ids.length) return { checked: 0, applied: 0 };
  const pend = ((await t("collection_candidates").select("id").eq("household_id", deps.householdId).eq("status", "pending").in("id", ids.slice(0, 200))) as { data: { id: string }[] | null }).data ?? [];
  let checked = 0;
  let applied = 0;
  for (const c of pend) {
    if (checked >= limit) break;
    const r = await autoApplyCandidate(deps, c.id).catch(() => ({ ran: false as const, reason: "error" }));
    if (r.ran) {
      checked++;
      if (r.created.length || r.linked.length || r.excluded) applied++;
    }
  }
  return { checked, applied };
}
