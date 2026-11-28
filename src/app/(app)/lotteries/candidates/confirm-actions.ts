"use server";

import { revalidatePath } from "next/cache";
import { currentHouseholdId, loadAppData, type Db } from "@/lib/server/lottery-service";
import { appendSourceUrl } from "@/lib/server/collector/run";
import { checkConfirmable, draftFromProposal, linkProposalToLottery, proposalConfirmEnabled, recordConfirmation, type ConfirmCheck } from "@/lib/server/proposals/confirm";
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
  if (!proposalConfirmEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const { row, check } = await checkConfirmable(c.db, c.householdId, String(input.proposalId), Number(input.version));
  if (!row) return { ok: false, error: check.blockers[0] ?? "登録案が見つかりません", check };
  const draft = check.ok ? draftFromProposal(row, await loadAppData(c.db, c.householdId), new Date()) : null;
  return { ok: true, check, draft };
}

export async function linkProposalAction(input: { proposalId: string; version: number; lotteryId: string; ack?: boolean }): Promise<R> {
  if (!proposalConfirmEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const r = await linkProposalToLottery(c.db, c.householdId, { proposalId: String(input.proposalId), version: Number(input.version), lotteryId: String(input.lotteryId), ack: !!input.ack, appendSource: appendSourceUrl });
  if (!r.ok) return r;
  revalidatePath("/lotteries/candidates");
  return { ok: true };
}

export async function recordCreatedAction(input: { proposalId: string; version: number; lotteryId: string }): Promise<R> {
  if (!proposalConfirmEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const r = (await (c.db as unknown as { from: (n: string) => any }).from("registration_proposals").select("id,proposal_key,candidate_id").eq("household_id", c.householdId).eq("id", String(input.proposalId)).maybeSingle()) as { data: { id: string; proposal_key: string; candidate_id: string } | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!r.data) return { ok: false, error: "登録案が見つかりません" };
  const cand = (await (c.db as unknown as { from: (n: string) => any }).from("collection_candidates").select("lottery_id").eq("id", r.data.candidate_id).maybeSingle()) as { data: { lottery_id: string | null } | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (cand.data?.lottery_id !== String(input.lotteryId)) return { ok: false, error: "登録した抽選と候補の結び付きを確認できません" };
  await recordConfirmation(c.db, c.householdId, r.data, "created", String(input.lotteryId));
  revalidatePath("/lotteries/candidates");
  return { ok: true };
}
