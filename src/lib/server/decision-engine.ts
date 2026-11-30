/**
 * 判断の主体の切替（PHASE_3_NEW_AI_LAUNCH §1）。設定は既存の列 `collection_settings.judgment_engine`（DBの移行なし）:
 *  - legacy（既定）: 旧方式（収集時の抽出・固定の判定）が登録・除外・統合・補足を行う。
 *  - case: **新方式（新AIの登録案）が唯一の自動判断の主体**。旧方式は原文の取得・保存・下書きの作成（人の確認用・補助の証拠）までで、
 *    登録・除外・重複の統合・既存の抽選の補足・候補どうしの統合をしない。新方式の自動の確定は `auto_register`（設定画面の「自動登録」）が ON のときだけ。
 * 列の名前は Stage 10D の「案件ベースの新判定」の切替だったが、その接続は無いまま撤去され（`case-model/judgment-engine.ts` は未使用）、
 * 新方式の切替として再利用する。2つの判断主体が同時に書き込まないこと: 読めない・不正な値は "unknown" とし、旧方式も新方式も自動で確定しない。
 * 切替・停止・復帰: `scripts/new-ai-launch.mjs`（既定は確認だけ）。停止＝自動登録を OFF（新方式の評価は続き、候補に残る。旧方式は復活しない）。
 */
import type { Db } from "@/lib/server/lottery-service";

export type DecisionEngine = "legacy" | "new" | "unknown";

export const decisionEngineOf = (stored: unknown): DecisionEngine => (stored === "case" ? "new" : stored === "legacy" ? "legacy" : "unknown");

export async function loadDecisionEngine(db: Db, householdId: string): Promise<{ engine: DecisionEngine; autoRegister: boolean }> {
  try {
    const r = (await (db as unknown as { from: (n: string) => any }).from("collection_settings").select("judgment_engine,auto_register").eq("household_id", householdId).maybeSingle()) as { data: { judgment_engine?: string; auto_register?: boolean } | null; error: unknown }; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.error || !r.data) return { engine: "unknown", autoRegister: false };
    return { engine: decisionEngineOf(r.data.judgment_engine), autoRegister: r.data.auto_register === true };
  } catch {
    return { engine: "unknown", autoRegister: false };
  }
}

/** 旧方式が候補・抽選の状態を確定してよいか（新方式の稼働中・設定が読めないときは false） */
export const legacyMayDecide = (e: DecisionEngine | undefined): boolean => e === undefined || e === "legacy";
