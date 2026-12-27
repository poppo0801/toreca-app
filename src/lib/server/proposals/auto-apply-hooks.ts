/**
 * 新方式の自動の確定（auto-apply.ts）を、本番シャドーのワーカー（/api/cron/shadow）へつなぐ部品。
 * 保存は既存の登録の経路（saveLottery・サービス権限・自動収集の扱い＝新しい店舗は未確認）。登録の印は旧方式の自動登録と同じ（source_kind=auto・is_new・registration_path=auto）。
 * 通知は既存の仕様のまま（自動登録された抽選と同じ扱い）。
 */
import { loadAppDataLite, saveLottery, type Db } from "@/lib/server/lottery-service";
import { appendSourceUrl } from "@/lib/server/collector/run";
import { loadExcludedChains } from "@/lib/server/collector/chain-exclusion-load";
import type { ShadowWorkerDeps } from "@/lib/server/shadow/worker";
import { productionGate } from "@/lib/server/shadow/proposal-job";
import { householdLeftJpy, loadShadowSettings } from "@/lib/server/shadow/worker";
import type { FinalizeAi } from "@/lib/judgment/xsource/finalize";
import { finalizeProposal } from "./finalize-job";
import { autoApplyCandidate, autoApplySweep, type AutoApplyDeps } from "./auto-apply";

type Loose = { from: (n: string) => any; rpc: (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 最終判断を渡す条件（AI・この実行を終えるべき時刻） */
export interface FinalizeHookOpts {
  ai: FinalizeAi;
  deadlineMs: number;
}
/** 最終判断に要る時間の目安（これより残り時間が少なければ、次の実行で判断する） */
export const FINALIZE_MIN_MS = 70_000;

/**
 * 最終判断の部品。呼び出し側（ワーカー）が世帯の排他（shadow_budget_lock）を持っている中で使う。
 * 調査と同じ本番のゲート・DBの予算（日次・月次・通算・1件の上限）を通ったときだけAIを呼ぶ
 */
export function finalizeFor(db: Db, householdId: string, o: FinalizeHookOpts, env: Record<string, string | undefined> = process.env): AutoApplyDeps["finalize"] {
  return async (a) => {
    const left = o.deadlineMs - Date.now();
    if (left < FINALIZE_MIN_MS) return { status: "wait", reason: "この実行の時間が足りない" };
    const st = await loadShadowSettings(db, householdId);
    if (!st || !st.enabled) return { status: "wait", reason: "停止中" };
    if (st.valid_until && Date.now() >= new Date(st.valid_until).getTime()) return { status: "wait", reason: "期限切れ" };
    const b = await householdLeftJpy(db, householdId, st, [], new Date());
    if (!b.ok) return { status: "wait", reason: "予算を確認できない" };
    const g = productionGate(env, householdId, st, b.spentDay);
    if (!g.ok) return { status: "wait", reason: "停止中" };
    return finalizeProposal({ ...a, ai: o.ai, remainingJpy: Math.min(b.left, st.per_case_cap_jpy), timeoutMs: Math.min(55_000, Math.floor((left - 10_000) / 2)) });
  };
}

export function autoApplyDepsFor(db: Db, householdId: string, env: Record<string, string | undefined> = process.env): AutoApplyDeps {
  return {
    db,
    householdId,
    env,
    loadData: (d, h) => loadAppDataLite(d, h),
    save: async (d, h, input) => {
      const s = await saveLottery(d, h, null, input, null, { asService: true, autoCollected: true });
      if (!s.ok) return { ok: false, error: s.error };
      await (d as unknown as Loose).from("lotteries").update({ source_kind: "auto", is_new: true, registration_path: "auto" }).eq("id", s.value.id);
      return { ok: true, id: s.value.id };
    },
    appendSource: appendSourceUrl,
    loadExcludedChains,
  };
}

export function makeAutoApplyHooks(db: Db, fin?: FinalizeHookOpts): NonNullable<ShadowWorkerDeps["autoApply"]> {
  const L = db as unknown as Loose;
  const depsOf = (hid: string): AutoApplyDeps => ({ ...autoApplyDepsFor(db, hid), ...(fin ? { finalize: finalizeFor(db, hid, fin) } : {}) });
  // 費用を記録できないときは、その世帯のシャドーを止める（予算の根拠が失われるため。ほかの記録の失敗と同じ扱い）
  const stopOn = async (hid: string, e: unknown): Promise<void> => {
    if (e instanceof Error && e.message === "finalize_record_failed") await L.from("shadow_settings").update({ enabled: false }).eq("household_id", hid);
  };
  return {
    candidate: async (householdId, candidateId) => {
      const r = await autoApplyCandidate(depsOf(householdId), candidateId).catch(async (e) => { await stopOn(householdId, e); return { ran: false as const, reason: "error" }; });
      return r.ran ? (r.finalized ?? `held${r.held.length}`) : r.reason;
    },
    sweep: async (workerId) => {
      const hh = ((await L.from("shadow_settings").select("household_id").eq("enabled", true).limit(5)) as { data: { household_id: string }[] | null }).data ?? [];
      let applied = 0;
      for (const { household_id: hid } of hh) {
        const lk = await L.rpc("shadow_budget_lock", { p_household: hid, p_worker: workerId, p_seconds: 290 }).then((x) => x, () => ({ data: false, error: true }));
        if (lk.error || lk.data !== true) continue;
        try {
          applied += (await autoApplySweep(depsOf(hid))).applied;
        } catch (e) {
          await stopOn(hid, e);
        } finally {
          await L.rpc("shadow_budget_unlock", { p_household: hid, p_worker: workerId }).then(() => undefined, () => undefined);
        }
      }
      return applied;
    },
  };
}
