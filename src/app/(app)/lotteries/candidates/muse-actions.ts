"use server";

import { createClient as createAdminClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { currentHouseholdId, type Db } from "@/lib/server/lottery-service";
import { isAdminProfile } from "@/lib/server/collector/admin-guard";
import { loadMuseDetail, museReviewEnabled, resolveMuseProposal, type MuseDetail } from "@/lib/server/muse-intake/resolve";
import { createClient } from "@/lib/supabase/server";

/**
 * Muse取込の保留解消（I5・例外処理）。既定OFF（MUSE_REVIEW=on のときだけ）。利用者のログイン（RLS）で世帯を決め、管理者プロフィールだけが操作できる。
 * 自動本登録が通常経路で、ここは保留・仮登録を人が解消するためだけの操作（通常経路はこの操作を待たない）。
 */
type R<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function ctx(): Promise<{ db: Db; householdId: string } | null> {
  try {
    const db = (await createClient()) as unknown as Db;
    const { data } = await db.auth.getUser();
    if (!data.user) return null;
    const householdId = await currentHouseholdId(db);
    return householdId ? { db, householdId } : null;
  } catch {
    return null;
  }
}

export async function loadMuseDetailAction(input: { proposalId: string; actor: string }): Promise<R<{ detail: MuseDetail }>> {
  if (!museReviewEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  if (!(await isAdminProfile(c.db, String(input.actor)))) return { ok: false, error: "この操作は管理者のプロフィールのみ実行できます" };
  const detail = await loadMuseDetail(c.db, c.householdId, String(input.proposalId));
  return detail ? { ok: true, detail } : { ok: false, error: "提案が見つかりません" };
}

const MESSAGE: Record<string, string> = {
  forbidden: "この操作は管理者のプロフィールのみ実行できます",
  invalid: "入力が正しくありません",
  not_found: "提案が見つかりません",
  not_current: "再送で新しい版になりました。画面を更新してください",
  cancelled: "取り消し済みの登録は、承認では復活しません",
  multi_product: "複数商品の提案です。商品を1つに修正してから承認してください",
  not_registered: "登録できませんでした（入力を確認してください）",
  failed: "保存できませんでした",
};

export async function resolveMuseAction(input: { proposalId: string; decision: string; actor: string; edits?: Record<string, string>; note?: string }): Promise<R<{ outcome: string; lotteryId?: string }>> {
  if (!museReviewEnabled()) return { ok: false, error: "この機能は有効になっていません" };
  const c = await ctx();
  if (!c) return { ok: false, error: "ログインが必要です" };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false, error: "サーバーの設定がありません" };
  const admin = createAdminClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db; // 登録の書き込み用。世帯は利用者の世帯に固定
  const r = await resolveMuseProposal({ userDb: c.db, serviceDb: admin, householdId: c.householdId, actorProfileId: String(input.actor), proposalId: String(input.proposalId), decision: String(input.decision), edits: input.edits, note: input.note });
  if (!r.ok) return { ok: false, error: MESSAGE[r.reason] ?? "保存できませんでした" };
  revalidatePath("/lotteries/candidates");
  revalidatePath("/lotteries");
  return { ok: true, outcome: r.outcome, ...(r.lotteryId ? { lotteryId: r.lotteryId } : {}) };
}
