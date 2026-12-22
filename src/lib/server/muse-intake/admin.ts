/**
 * I4: Muse取込のトークン管理・スイッチ切替（サービス権限・世帯は呼び出し側が確定して渡す）。
 * 認可（ログイン・世帯・管理者）は呼び出し側（サーバーアクション）の責務。ここは渡された世帯の行だけを操作する。
 * トークン原文は発行・再発行の戻り値で1回だけ返す。保存・ログ・監査には入れない（保存するのは SHA-256 のみ）。
 * 監査は既存の audit_logs（追記専用）へ追記する。after_json にはラベル・期限・スイッチ値だけを入れ、原文・ハッシュは入れない。
 */
import { randomBytes } from "node:crypto";
import type { Db } from "@/lib/server/lottery-service";
import { hashToken } from "./auth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);

export const MAX_ACTIVE_TOKENS = 10;
export const STAGES = ["proposals_only", "auto_register"] as const;
export type Stage = (typeof STAGES)[number];

export interface Actor { authUserId: string; profileId: string }
export interface TokenView { id: string; label: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null; revokedAt: string | null }
export interface SettingsView { intakeEnabled: boolean; autoRegisterEnabled: boolean; stage: Stage; updatedAt: string | null }
export interface EnvStops { intakeDisabled: boolean; autoRegisterDisabled: boolean }
export interface MuseAdminState { tokens: TokenView[]; settings: SettingsView; envStops: EnvStops }
export type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** 環境変数の停止スイッチの有無だけ返す（値は返さない） */
export const envStops = (env: Record<string, string | undefined> = process.env): EnvStops => ({
  intakeDisabled: env.MUSE_INTAKE_DISABLED === "1",
  autoRegisterDisabled: env.MUSE_AUTO_REGISTER_DISABLED === "1",
});

/** 原文: 接頭辞 + 256bit乱数（受付APIの Bearer 形式 \S{8,200} に収まる） */
export const generateRawToken = (): string => `tm_${randomBytes(32).toString("base64url")}`;

/** 一覧と設定。token_hash は取得しない */
export async function loadState(db: Db, householdId: string, env?: Record<string, string | undefined>): Promise<Res<{ state: MuseAdminState }>> {
  const [tk, st] = await Promise.all([
    t(db, "muse_api_tokens").select("id,label,created_at,expires_at,last_used_at,revoked_at").eq("household_id", householdId).order("created_at", { ascending: false }).limit(100),
    t(db, "muse_intake_settings").select("intake_enabled,auto_register_enabled,stage,updated_at").eq("household_id", householdId).limit(1).maybeSingle(),
  ]);
  if (tk.error || st.error) return { ok: false, error: "読み込めませんでした" };
  const s = st.data as { intake_enabled: boolean; auto_register_enabled: boolean; stage: Stage; updated_at: string } | null;
  return {
    ok: true,
    state: {
      tokens: ((tk.data ?? []) as { id: string; label: string; created_at: string; expires_at: string | null; last_used_at: string | null; revoked_at: string | null }[]).map((r) => ({
        id: r.id, label: r.label, createdAt: r.created_at, expiresAt: r.expires_at, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at,
      })),
      // 行なし＝すべてOFF（I1の安全側の既定）
      settings: s ? { intakeEnabled: s.intake_enabled, autoRegisterEnabled: s.auto_register_enabled, stage: s.stage, updatedAt: s.updated_at } : { intakeEnabled: false, autoRegisterEnabled: false, stage: "proposals_only", updatedAt: null },
      envStops: envStops(env),
    },
  };
}

async function audit(db: Db, householdId: string, actor: Actor, entityType: string, entityId: string | null, action: "insert" | "update", before: object | null, after: object): Promise<void> {
  // 監査の失敗で操作自体は戻さない（原文・ハッシュは入れない）
  await t(db, "audit_logs").insert({ household_id: householdId, actor_profile_id: actor.profileId, actor_auth_user_id: actor.authUserId, entity_type: entityType, entity_id: entityId, action, before_json: before, after_json: after });
}

export interface IssueInput { label: string; expiresAt: string | null }

/** 発行。原文は戻り値のみ。DBにはSHA-256だけ保存する */
export async function issueToken(db: Db, householdId: string, actor: Actor, input: IssueInput, now: Date = new Date()): Promise<Res<{ id: string; raw: string }>> {
  const label = input.label.trim();
  if (label.length < 1 || label.length > 60) return { ok: false, error: "名前は1〜60文字で入力してください" };
  let expires: string | null = null;
  if (input.expiresAt) {
    const d = new Date(input.expiresAt);
    if (Number.isNaN(d.getTime()) || d.getTime() <= now.getTime()) return { ok: false, error: "有効期限は未来の日時にしてください" };
    expires = d.toISOString();
  }
  const { count } = await t(db, "muse_api_tokens").select("id", { count: "exact", head: true }).eq("household_id", householdId).is("revoked_at", null);
  if ((count ?? 0) >= MAX_ACTIVE_TOKENS) return { ok: false, error: `有効なトークンは${MAX_ACTIVE_TOKENS}件までです。不要なものを失効してください` };
  const raw = generateRawToken();
  const { data, error } = await t(db, "muse_api_tokens").insert({ household_id: householdId, label, token_hash: hashToken(raw), created_by: actor.authUserId, expires_at: expires, created_at: now.toISOString() }).select("id").single();
  if (error || !data) return { ok: false, error: "発行できませんでした" };
  await audit(db, householdId, actor, "muse_api_tokens", data.id, "insert", null, { label, expires_at: expires });
  return { ok: true, id: data.id as string, raw };
}

/** 失効（即時）。他世帯・失効済みの行は変更しない */
export async function revokeToken(db: Db, householdId: string, actor: Actor, tokenId: string, now: Date = new Date()): Promise<Res> {
  const { data, error } = await t(db, "muse_api_tokens").update({ revoked_at: now.toISOString() }).eq("id", tokenId).eq("household_id", householdId).is("revoked_at", null).select("id,label");
  if (error) return { ok: false, error: "失効できませんでした" };
  if (!data?.length) return { ok: false, error: "対象のトークンが見つからないか、すでに失効しています" };
  await audit(db, householdId, actor, "muse_api_tokens", tokenId, "update", { revoked: false }, { revoked: true, label: data[0].label });
  return { ok: true };
}

/** 再発行 = 新規発行（旧トークンのラベル・有効期限を引き継ぐ）→ 旧トークン失効。旧が先に止まらないよう、新の発行を先に行う */
export async function reissueToken(db: Db, householdId: string, actor: Actor, tokenId: string, now: Date = new Date()): Promise<Res<{ id: string; raw: string }>> {
  const { data: old } = await t(db, "muse_api_tokens").select("label,expires_at,revoked_at").eq("id", tokenId).eq("household_id", householdId).limit(1).maybeSingle();
  if (!old) return { ok: false, error: "対象のトークンが見つかりません" };
  if (old.revoked_at) return { ok: false, error: "すでに失効しています。新規に発行してください" };
  const keep = old.expires_at && new Date(old.expires_at).getTime() > now.getTime() ? (old.expires_at as string) : null;
  const issued = await issueToken(db, householdId, actor, { label: old.label, expiresAt: keep }, now);
  if (!issued.ok) return issued;
  const rev = await revokeToken(db, householdId, actor, tokenId, now);
  if (!rev.ok) {
    // 旧が失効できなかった場合は、新も失効して二重に有効な状態を残さない
    await revokeToken(db, householdId, actor, issued.id, now);
    return { ok: false, error: "再発行できませんでした（旧トークンを失効できませんでした）" };
  }
  return issued;
}

export interface SettingsInput { intakeEnabled: boolean; autoRegisterEnabled: boolean; stage: Stage }

/** スイッチ切替。自動本登録ONは stage=auto_register が必要（DB制約と同じ）。stage を proposals_only に戻すときは自動本登録もOFFにする */
export async function updateSettings(db: Db, householdId: string, actor: Actor, input: SettingsInput): Promise<Res<{ settings: SettingsView }>> {
  if (!(STAGES as readonly string[]).includes(input.stage)) return { ok: false, error: "不正な段階です" };
  const next = { ...input, autoRegisterEnabled: input.stage === "proposals_only" ? false : input.autoRegisterEnabled };
  if (next.autoRegisterEnabled && next.stage !== "auto_register") return { ok: false, error: "自動本登録をONにするには、段階を「自動本登録」にしてください" };
  const { data: cur } = await t(db, "muse_intake_settings").select("intake_enabled,auto_register_enabled,stage").eq("household_id", householdId).limit(1).maybeSingle();
  const { data, error } = await t(db, "muse_intake_settings")
    .upsert({ household_id: householdId, intake_enabled: next.intakeEnabled, auto_register_enabled: next.autoRegisterEnabled, stage: next.stage, updated_by: actor.authUserId }, { onConflict: "household_id" })
    .select("intake_enabled,auto_register_enabled,stage,updated_at")
    .single();
  if (error || !data) return { ok: false, error: "切り替えられませんでした" };
  await audit(db, householdId, actor, "muse_intake_settings", null, cur ? "update" : "insert", cur ?? null, { intake_enabled: data.intake_enabled, auto_register_enabled: data.auto_register_enabled, stage: data.stage });
  return { ok: true, settings: { intakeEnabled: data.intake_enabled, autoRegisterEnabled: data.auto_register_enabled, stage: data.stage, updatedAt: data.updated_at } };
}
