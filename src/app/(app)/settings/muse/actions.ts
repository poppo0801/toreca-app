"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ADMIN_ONLY_MESSAGE, isAdminProfile } from "@/lib/server/collector/admin-guard";
import { currentHouseholdId, type Db } from "@/lib/server/lottery-service";
import { issueToken, loadState, reissueToken, revokeToken, STAGES, updateSettings, type Actor, type MuseAdminState, type Res, type SettingsView } from "@/lib/server/muse-intake/admin";
import { adminDb } from "@/lib/server/x-oauth-server";
import { isSupabaseMode } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

/**
 * I4: Muse取込のトークン管理・スイッチ切替。
 * 認可: ログイン → 世帯（RLS・currentHouseholdId）→ 管理者プロフィール（isAdminProfile。既存の管理操作と同じ判定）。読み取りも管理者のみ。
 * トークン・設定の表は service_role のみが読み書きできるため、認可を通ったあとにだけ service_role を使い、世帯は常に自世帯に固定する（引数の世帯は受け取らない）。
 */
const id = z.uuid();

async function ctx(profileId: string | null | undefined): Promise<{ db: Db; householdId: string; actor: Actor } | { error: string }> {
  if (!isSupabaseMode) return { error: "Supabaseモード（ログイン後）でのみ利用できます" };
  const user = (await createClient()) as unknown as Db;
  const { data: auth } = await user.auth.getUser();
  if (!auth.user) return { error: "ログインが必要です" };
  const householdId = await currentHouseholdId(user);
  if (!householdId || !profileId) return { error: "ログインが必要です" };
  if (!(await isAdminProfile(user, profileId))) return { error: ADMIN_ONLY_MESSAGE };
  const db = adminDb();
  if (!db) return { error: "サーバー設定が未完了です" };
  return { db, householdId, actor: { authUserId: auth.user.id, profileId } };
}

export async function loadMuseStateAction(profileId: string | null): Promise<Res<{ state: MuseAdminState }>> {
  const c = await ctx(profileId);
  if ("error" in c) return { ok: false, error: c.error };
  return loadState(c.db, c.householdId);
}

const issueSchema = z.object({ label: z.string().trim().min(1).max(60), expiresAt: z.string().max(40).nullable() });

/** 戻り値の raw は発行直後の1回だけ画面に出す。保存・ログ・URLには残さない */
export async function issueTokenAction(profileId: string | null, raw: z.input<typeof issueSchema>): Promise<Res<{ id: string; raw: string }>> {
  const p = issueSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "名前は1〜60文字で入力してください" };
  const c = await ctx(profileId);
  if ("error" in c) return { ok: false, error: c.error };
  const r = await issueToken(c.db, c.householdId, c.actor, p.data);
  revalidatePath("/settings/muse");
  return r;
}

export async function revokeTokenAction(profileId: string | null, tokenId: string): Promise<Res> {
  if (!id.safeParse(tokenId).success) return { ok: false, error: "不正な指定です" };
  const c = await ctx(profileId);
  if ("error" in c) return { ok: false, error: c.error };
  const r = await revokeToken(c.db, c.householdId, c.actor, tokenId);
  revalidatePath("/settings/muse");
  return r;
}

export async function reissueTokenAction(profileId: string | null, tokenId: string): Promise<Res<{ id: string; raw: string }>> {
  if (!id.safeParse(tokenId).success) return { ok: false, error: "不正な指定です" };
  const c = await ctx(profileId);
  if ("error" in c) return { ok: false, error: c.error };
  const r = await reissueToken(c.db, c.householdId, c.actor, tokenId);
  revalidatePath("/settings/muse");
  return r;
}

const settingsSchema = z.object({ intakeEnabled: z.boolean(), autoRegisterEnabled: z.boolean(), stage: z.enum(STAGES) });

export async function updateSettingsAction(profileId: string | null, raw: z.input<typeof settingsSchema>): Promise<Res<{ settings: SettingsView }>> {
  const p = settingsSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "不正な指定です" };
  const c = await ctx(profileId);
  if ("error" in c) return { ok: false, error: c.error };
  const r = await updateSettings(c.db, c.householdId, c.actor, p.data);
  revalidatePath("/settings/muse");
  return r;
}
