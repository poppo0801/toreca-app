/**
 * I2: Muse取込のトークン認証・停止スイッチ。トークン原文は保存・ログ出力しない（SHA-256のみ照合）。
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Db } from "@/lib/server/lottery-service";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);

export const REQUIRED_SCOPE = "proposals:write";
export const hashToken = (raw: string): string => createHash("sha256").update(raw).digest("hex");

export type AuthResult =
  | { ok: true; tokenId: string; householdId: string }
  | { ok: false; status: 401 | 403; code: "unauthorized" | "forbidden_scope" };

export async function authenticate(db: Db, authorization: string | null, now: Date): Promise<AuthResult> {
  const given = /^Bearer\s+(\S{8,200})$/i.exec(authorization ?? "")?.[1];
  if (!given) return { ok: false, status: 401, code: "unauthorized" };
  const hash = hashToken(given);
  const { data, error } = await t(db, "muse_api_tokens").select("id,household_id,token_hash,scopes,expires_at,revoked_at").eq("token_hash", hash).limit(1).maybeSingle();
  if (error || !data) return { ok: false, status: 401, code: "unauthorized" };
  const row = data as { id: string; household_id: string; token_hash: string; scopes: string[]; expires_at: string | null; revoked_at: string | null };
  // 索引の等価検索の後に、定数時間でも照合する
  const a = Buffer.from(row.token_hash, "utf8");
  const b = Buffer.from(hash, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, status: 401, code: "unauthorized" };
  if (row.revoked_at) return { ok: false, status: 401, code: "unauthorized" };
  if (row.expires_at && new Date(row.expires_at).getTime() <= now.getTime()) return { ok: false, status: 401, code: "unauthorized" };
  if (!row.scopes?.includes(REQUIRED_SCOPE)) return { ok: false, status: 403, code: "forbidden_scope" };
  // 使用日時（失敗しても受付は止めない）
  await t(db, "muse_api_tokens").update({ last_used_at: now.toISOString() }).eq("id", row.id);
  return { ok: true, tokenId: row.id, householdId: row.household_id };
}

/** 取込が有効か。MUSE_INTAKE_DISABLED=1 または 設定行なし・intake_enabled=false なら停止。自動本登録スイッチはI2では見ない */
export async function intakeEnabled(db: Db, householdId: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (env.MUSE_INTAKE_DISABLED === "1") return false;
  const { data, error } = await t(db, "muse_intake_settings").select("intake_enabled").eq("household_id", householdId).limit(1).maybeSingle();
  if (error) return false; // 読めないときは止める側に倒す
  return (data as { intake_enabled?: boolean } | null)?.intake_enabled === true;
}
