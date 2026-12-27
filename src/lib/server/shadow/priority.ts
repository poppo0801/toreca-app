/**
 * シャドーの待ち行列の優先順位（EVIDENCE_UTILIZATION。AIは呼ばない・費用0）。
 *  - 日次の予算（1日に処理できるのは十数件）に対して待ちが増え続けると、古い順の処理では締切直前・新規の候補が後回しになる。
 *  - リース（DB関数 shadow_lease）は next_run_at の順に確保する。ここでは、待ちのジョブの next_run_at を優先度に合わせて動かすだけで、DBの移行は要らない。
 *  - JUDGMENT_IDENTITY_EFFICIENCY F4: 以前は「新AIの登録案が1件でもあれば評価済み」とし、旧方式の締切が過ぎていれば skipped にしていた（部分完了・再開待ちの候補が対象外になりえた）。
 *    いまは、評価済み＝**新AIが全ての機会の評価を完了した**（現行の版に、調査途中で中断した項目が無い）こと。閉じる（skipped）のは、新AIが完了済みで、
 *    新AI自身が読んだ締切（除外以外の機会の締切の最も遅いもの）も旧方式の締切も過ぎているときだけ。旧方式の締切は優先度の手がかりにだけ使い、未調査の機会を捨てる根拠にしない。
 *  - 再開待ち（調査の続き）のジョブは最優先（始めた調査を完了させる）。一律の再実行・削除はしない。判別できない（締切が不明）ものは通常の順番のまま。
 */
export type QueueTier = 0 | 1 | 2;
export type QueueDecision = { action: "skip"; reason: "deadline_passed" | "not_pending" } | { action: "keep"; tier: QueueTier };

export interface QueueCandidateView {
  status: string | null;
  /** 旧方式の登録値の締切（YYYY-MM-DD・日本時間）。不明は null */
  deadline: string | null;
  /** この候補に新AIの登録案が既にあるか（1件でも） */
  evaluatedBefore: boolean;
  /** 新AIの評価が完了しているか（現行の版に未完了＝調査途中で中断した項目が無い）。未指定は evaluatedBefore と同じ扱い（旧い呼び出し） */
  completedByNewAi?: boolean;
  /** 新AIが読んだ締切（除外以外の機会のうち最も遅いもの。YYYY-MM-DD）。不明は null。全て除外なら "excluded" */
  newAiDeadline?: string | null | "excluded";
  /** このジョブが調査の続き（再開待ち） */
  continuation?: boolean;
  /** 世帯の判断の主体が新方式（NEW_AI_LAUNCH） */
  newEngine?: boolean;
}

const jstDay = (d: Date): string => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string): number => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);
const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** 1件の判定（純関数） */
export function queueDecision(c: QueueCandidateView, now: Date): QueueDecision {
  const today = jstDay(now);
  // NEW_AI_LAUNCH: 新方式が判断の主体のときは、確定の対象（確認待ち）でない候補のジョブは閉じる。
  // 切替の前に処理済み（除外・重複・登録済み）の候補を評価しても反映先が無く、確認待ちの候補を後回しにして予算を使っていた（11/30 の始動の直後に9件・約¥20）
  if (c.newEngine && c.status !== null && c.status !== "pending") return { action: "skip", reason: "not_pending" };
  if (c.continuation) return { action: "keep", tier: 0 };
  const complete = c.completedByNewAi ?? c.evaluatedBefore;
  const legacyPassed = isDay(c.deadline) && c.deadline < today;
  // 新AIの読みでも終わっている（新AIの締切が過ぎた・全て除外）。新AIの締切が分からないときは旧方式の締切だけでは閉じない（旧い呼び出しとの互換: newAiDeadline 未指定なら従来どおり）
  const newAiPassed = c.newAiDeadline === undefined ? true : c.newAiDeadline === "excluded" || (isDay(c.newAiDeadline) && c.newAiDeadline < today);
  // 旧方式の締切が過ぎた: 新AIが完了済みで新AIの読みでも終わっていれば閉じる。それ以外（未完了・新AIの締切は先）は後回しにして必ず評価する（捨てない）
  if (legacyPassed) return complete && newAiPassed ? { action: "skip", reason: "deadline_passed" } : { action: "keep", tier: 2 };
  const left = isDay(c.deadline) ? daysBetween(today, c.deadline) : null;
  // 締切が3日以内・旧方式で確認待ち（人の判断を待っている）・新AIで評価を完了していない候補を先に
  if ((left !== null && left <= 3) || c.status === "pending" || !complete) return { action: "keep", tier: 0 };
  // 旧方式で除外・重複と判断済みで、新AIでも評価済みの候補は後に（再評価の価値が相対的に低い）
  if (c.status === "excluded" || c.status === "duplicate") return { action: "keep", tier: 2 };
  return { action: "keep", tier: 1 };
}

/** 優先度に応じた次回の確保時刻。tier0 は作成時刻の1日前（古い通常のジョブより先）、tier2 は少なくとも6時間後 */
export function nextRunFor(tier: QueueTier, job: { created_at: string; next_run_at: string }, now: Date): string | null {
  if (tier === 0) {
    const t = new Date(new Date(job.created_at).getTime() - 86_400_000).toISOString();
    return t < job.next_run_at ? t : null;
  }
  if (tier === 2) {
    const t = new Date(now.getTime() + 6 * 3_600_000).toISOString();
    return job.next_run_at < t ? t : null;
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (n: string) => any };

const INTERRUPTED = new Set(["limit_time", "limit_cost", "limit_calls", "agent_failed"]);
type PropRow = { candidate_id: string; decision: string; verified: boolean; end_reason: string | null; held_reasons: string[] | null; fields: { deadline?: { value?: string | null } } | null };
/** 現行の版の登録案から、新AIの完了・新AIの締切を求める（generate.ts storedRowInterrupted と同じ基準） */
export function newAiView(rows: readonly PropRow[]): { completed: boolean; deadline: string | null | "excluded" } {
  const interrupted = (r: PropRow) => r.decision === "none" || (r.held_reasons ?? []).some((x) => x.startsWith("budget_") || x === "judge_failed") || (INTERRUPTED.has(r.end_reason ?? "") && !(r.verified && (r.decision === "register" || r.decision === "exclude")));
  const live = rows.filter((r) => r.decision !== "exclude");
  const days = live.map((r) => String(r.fields?.deadline?.value ?? "").slice(0, 10)).filter(isDay).sort();
  return { completed: rows.length > 0 && !rows.some(interrupted), deadline: rows.length > 0 && live.length === 0 ? "excluded" : live.length > 0 && days.length === live.length ? days[days.length - 1] : null };
}

/** 期限の来た待ちのジョブ（最大 limit 件）に優先度をつける。失敗しても例外を出さない（ワーカーは従来の順で続ける） */
export async function prioritizeShadowQueue(db: unknown, now: Date, limit = 120): Promise<{ checked: number; skipped: number; raised: number; lowered: number }> {
  const out = { checked: 0, skipped: 0, raised: 0, lowered: 0 };
  try {
    const t = (n: string) => (db as Loose).from(n);
    // 期限の来たジョブだけ（予算・間隔で先送りしたジョブを前へ戻して空回りさせない）
    const q = await t("shadow_jobs").select("id,household_id,candidate_id,created_at,next_run_at,last_error").eq("status", "queued").lte("next_run_at", now.toISOString()).order("next_run_at", { ascending: true }).limit(limit);
    const jobs = (q.data ?? []) as { id: string; household_id: string; candidate_id: string; created_at: string; next_run_at: string; last_error: string | null }[];
    if (!jobs.length) return out;
    const ids = [...new Set(jobs.map((j) => j.candidate_id))];
    // Egress削減(#258): draft 全体・fields 全体は読まず、締切の部分だけを読む
    const slim = ((await t("collection_candidates").select("id,status,due_at,dl:draft->input->applyDeadline->>date,tdl:draft->triage->>deadline").in("id", ids)).data ?? []) as { id: string; status: string | null; due_at?: string | null; dl: string | null; tdl: string | null }[];
    const cands = slim.map((r) => ({ id: r.id, status: r.status, due_at: r.due_at, draft: { input: { applyDeadline: { date: r.dl } }, triage: { deadline: r.tdl } } }));
    const propsRaw = ((await t("registration_proposals").select("candidate_id,decision,verified,end_reason,held_reasons,dl:fields->deadline->>value").eq("mode", "real").is("superseded_at", null).in("candidate_id", ids)).data ?? []) as (Omit<PropRow, "fields"> & { dl: string | null })[];
    const props: PropRow[] = propsRaw.map(({ dl, ...r }) => ({ ...r, fields: { deadline: { value: dl } } }));
    const byCand = new Map<string, PropRow[]>();
    for (const p of props) byCand.set(p.candidate_id, [...(byCand.get(p.candidate_id) ?? []), p]);
    const byId = new Map(cands.map((c) => [c.id, c]));
    const hids = [...new Set(jobs.map((j) => j.household_id))];
    const engines = ((await t("collection_settings").select("household_id,judgment_engine").in("household_id", hids)).data ?? []) as { household_id: string; judgment_engine: string | null }[];
    const newEngine = new Set(engines.filter((e) => e.judgment_engine === "case").map((e) => e.household_id));
    for (const j of jobs) {
      const c = byId.get(j.candidate_id);
      if (!c) continue;
      out.checked++;
      const rows = byCand.get(j.candidate_id) ?? [];
      const v = newAiView(rows);
      // 締切: 旧方式の下書き → 新方式の一次判定が原文から読んだ締切 → 一覧の表示の締切（due_at・日本時間の日付）の順。新方式の単独運用では下書きが無いため、一次判定の締切で順番を決める
      const dueDay = c.due_at ? new Date(new Date(c.due_at).getTime() + 9 * 3_600_000).toISOString().slice(0, 10) : null;
      const d = queueDecision({ status: c.status, deadline: c.draft?.input?.applyDeadline?.date ?? c.draft?.triage?.deadline ?? dueDay, evaluatedBefore: rows.length > 0, completedByNewAi: v.completed, newAiDeadline: v.deadline, continuation: j.last_error === "resume", newEngine: newEngine.has(j.household_id) }, now);
      if (d.action === "skip") {
        const r = await t("shadow_jobs").update({ status: "skipped", skip_reason: d.reason, updated_at: now.toISOString() }).eq("id", j.id).eq("status", "queued");
        if (!r.error) out.skipped++;
        continue;
      }
      // 後回しは1回だけ（印 low_priority）。繰り返し後回しにして、ずっと処理されない状態にしない
      if (d.tier === 2 && j.last_error === "low_priority") continue;
      const next = nextRunFor(d.tier, j, now);
      if (!next) continue;
      const r = await t("shadow_jobs").update(d.tier === 2 ? { next_run_at: next, last_error: "low_priority" } : { next_run_at: next }).eq("id", j.id).eq("status", "queued");
      if (!r.error) d.tier === 0 ? out.raised++ : out.lowered++;
    }
  } catch {
    /* 優先度づけの失敗は無視する（従来の順で処理する） */
  }
  return out;
}
