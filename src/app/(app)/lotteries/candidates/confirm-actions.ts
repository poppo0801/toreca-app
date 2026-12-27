"use server";

import { revalidatePath } from "next/cache";
import { currentHouseholdId, loadAppDataLite, saveLottery, type Db } from "@/lib/server/lottery-service";
import type { LotteryInput } from "@/lib/lottery-input";
import { appendSourceUrl } from "@/lib/server/collector/run";
import { checkConfirmable, draftFromProposal, linkProposalToLottery, candidateConfirmEnabled, saveProposalLottery, type ConfirmCheck } from "@/lib/server/proposals/confirm";
import { opportunitiesOf } from "@/lib/server/proposals/candidate-view";
import type { LotteryDraft } from "@/lib/lottery-match";
import { createClient } from "@/lib/supabase/server";

/**
 * 人が確定する登録案の操作（半自動運用の準備・PILOT_READINESS §3）。**既定OFF**（proposalConfirmEnabled）。利用者のログイン（RLS）で実行する。
 *  - prepare: 確定の直前の検査と、登録フォームの下書き（新規の登録は、既存の登録フォームの保存の経路で行う）
 *  - link: 人が選んだ照合先（AIの照合先・照合の後に増えた似た抽選のどれか）に、この候補の情報源URLを追加し、候補を結び付ける。抽選の確定情報は変えない
 *  - recordCreated: 既存の登録フォームで登録した抽選を、登録案のレビューの履歴に記録する
 * 自動の登録・変更・削除・通知はしない。
 */
type R<T = object> = ({ ok: true } & T) | { ok: false; error: string; check?: ConfirmCheck };

async function ctx(): Promise<{ db: Db; householdId: string; userId: string } | null> {
  try {
    const db = (await createClient()) as unknown as Db;
    const { data } = await db.auth.getUser();
    if (!data.user) return null;
    const householdId = await currentHouseholdId(db);
    return householdId ? { db, householdId, userId: data.user.id } : null;
  } catch {
    return null;
  }
}

export async function prepareConfirmAction(input: { proposalId: string; version: number }): Promise<R<{ check: ConfirmCheck; draft: LotteryDraft | null }>> {
  if (!candidateConfirmEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const { row, check } = await checkConfirmable(c.db, c.householdId, String(input.proposalId), Number(input.version));
  if (!row) return { ok: false, error: check.blockers[0] ?? "登録案が見つかりません", check };
  let draft: LotteryDraft | null = null;
  if (check.ok) {
    // 最終判断があれば、その系列・店舗・商品をそのままフォームに入れる（無ければ調査の値）
    const data = await loadAppDataLite(c.db, c.householdId);
    const cand = ((await c.db.from("collection_candidates").select("draft,source_url").eq("id", row.candidate_id).maybeSingle()).data ?? null) as { draft: unknown; source_url: string | null } | null;
    const now = new Date();
    draft = draftFromProposal(row, data, now, cand?.source_url ?? undefined);
    const o = opportunitiesOf({ draft: cand?.draft ?? null, reasons: [], source_url: cand?.source_url ?? null }, [{ ...row, item_no: 1 } as never], data, now)[0];
    if (o?.input) draft = { ...draft, input: o.input, modePending: o.modePending };
  }
  return { ok: true, check, draft };
}

export async function linkProposalAction(input: { proposalId: string; version: number; lotteryId: string; ack?: boolean }): Promise<R> {
  if (!candidateConfirmEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const r = await linkProposalToLottery(c.db, c.householdId, { proposalId: String(input.proposalId), version: Number(input.version), lotteryId: String(input.lotteryId), ack: !!input.ack, actor: c.userId, appendSource: appendSourceUrl });
  if (!r.ok) return r;
  revalidatePath("/lotteries/candidates");
  return { ok: true };
}

/**
 * 新規に登録（登録フォームの保存の差し替え・LIVE_SNAPSHOT_REVIEW §4-②）。保存の直前に、サーバー側で版・候補・照合・最新の抽選との重複を確かめる。
 * 保存は既存の saveLottery（候補の確認・登録と同じ扱い: 応募の記録は作らない・要チェックにしない）
 */
export async function saveProposalLotteryAction(input: { proposalId: string; version: number; input: LotteryInput; ack?: boolean }): Promise<{ ok: true; createdIds: string[] } | { ok: false; error: string }> {
  if (!candidateConfirmEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const r = await saveProposalLottery(c.db, c.householdId, {
    proposalId: String(input.proposalId),
    version: Number(input.version),
    input: input.input,
    ack: !!input.ack,
    actor: c.userId,
    loadData: (db, hid) => loadAppDataLite(db, hid),
    save: async (db, hid, li, actor) => {
      void actor; // 排他の印にだけ使う（利用者のID。プロフィールIDではないので、抽選の更新者には入れない）
      const saved = await saveLottery(db, hid, null, { ...li, isManaged: false, applications: [] }, null);
      if (!saved.ok) return { ok: false, error: saved.error };
      await db.from("lotteries").update({ source_kind: "auto", is_new: true, registration_path: "auto_confirmed", confirmed_at: new Date().toISOString() }).eq("id", saved.value.id);
      return { ok: true, id: saved.value.id };
    },
  });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath("/lotteries/candidates");
  return { ok: true, createdIds: [r.id] };
}
