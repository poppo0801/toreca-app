/**
 * 新方式の自動の確定（auto-apply.ts）を、本番シャドーのワーカー（/api/cron/shadow）へつなぐ部品。
 * 保存は既存の登録の経路（saveLottery・サービス権限・自動収集の扱い＝新しい店舗は未確認）。登録の印は旧方式の自動登録と同じ（source_kind=auto・is_new・registration_path=auto）。
 * 通知は既存の仕様のまま（自動登録された抽選と同じ扱い）。
 */
import { loadAppData, saveLottery, type Db } from "@/lib/server/lottery-service";
import { appendSourceUrl } from "@/lib/server/collector/run";
import { loadExcludedChains } from "@/lib/server/collector/chain-exclusion-load";
import type { ShadowWorkerDeps } from "@/lib/server/shadow/worker";
import { autoApplyCandidate, autoApplySweep, type AutoApplyDeps } from "./auto-apply";

type Loose = { from: (n: string) => any; rpc: (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }; // eslint-disable-line @typescript-eslint/no-explicit-any

export function autoApplyDepsFor(db: Db, householdId: string, env: Record<string, string | undefined> = process.env): AutoApplyDeps {
  return {
    db,
    householdId,
    env,
    loadData: (d, h) => loadAppData(d, h),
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

export function makeAutoApplyHooks(db: Db): NonNullable<ShadowWorkerDeps["autoApply"]> {
  const L = db as unknown as Loose;
  return {
    candidate: async (householdId, candidateId) => {
      const r = await autoApplyCandidate(autoApplyDepsFor(db, householdId), candidateId);
      return r.ran ? (r.finalized ?? `held${r.held.length}`) : r.reason;
    },
    sweep: async (workerId) => {
      const hh = ((await L.from("shadow_settings").select("household_id").eq("enabled", true).limit(5)) as { data: { household_id: string }[] | null }).data ?? [];
      let applied = 0;
      for (const { household_id: hid } of hh) {
        const lk = await L.rpc("shadow_budget_lock", { p_household: hid, p_worker: workerId, p_seconds: 120 }).then((x) => x, () => ({ data: false, error: true }));
        if (lk.error || lk.data !== true) continue;
        try {
          applied += (await autoApplySweep(autoApplyDepsFor(db, hid))).applied;
        } finally {
          await L.rpc("shadow_budget_unlock", { p_household: hid, p_worker: workerId }).then(() => undefined, () => undefined);
        }
      }
      return applied;
    },
  };
}
