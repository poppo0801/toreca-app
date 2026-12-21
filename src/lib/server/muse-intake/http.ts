/**
 * I2: Muse取込のHTTP層（認証 → 停止スイッチ → 本文サイズ → 処理）。ルートから呼ぶ。エラー形式は {error:{code,message}}。
 */
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type { Db } from "@/lib/server/lottery-service";
import { authenticate, intakeEnabled } from "./auth";
import { batchStatus, processBatch, type IntakeCode } from "./service";
import { MAX_BODY_BYTES } from "./validate";

export const errorResponse = (status: number, code: IntakeCode, message: string, headers?: Record<string, string>) =>
  NextResponse.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...headers } });

const MESSAGES = { unauthorized: "認証に失敗しました", forbidden_scope: "このトークンには必要な権限がありません", intake_disabled: "取込は停止中です" } as const;

function serviceDb(): Db | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db;
}

async function gate(req: Request, db: Db) {
  const auth = await authenticate(db, req.headers.get("authorization"), new Date());
  if (!auth.ok) return { err: errorResponse(auth.status, auth.code, MESSAGES[auth.code]) };
  if (!(await intakeEnabled(db, auth.householdId))) return { err: errorResponse(503, "intake_disabled", MESSAGES.intake_disabled) };
  return { auth };
}

export async function handlePost(req: Request, injected?: Db): Promise<Response> {
  const db = injected ?? serviceDb();
  if (!db) return errorResponse(500, "server_error", "サーバー設定が未完了です");
  const g = await gate(req, db);
  if (g.err) return g.err;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return errorResponse(413, "payload_too_large", "本文は256KBまでです");
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return errorResponse(413, "payload_too_large", "本文は256KBまでです");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return errorResponse(400, "validation_failed", "JSONとして読めません");
  }
  const out = await processBatch(db, { householdId: g.auth.householdId, tokenId: g.auth.tokenId, body, now: new Date() });
  if (out.kind === "error") return errorResponse(out.status, out.code, out.message, out.retryAfter ? { "Retry-After": String(out.retryAfter) } : undefined);
  return NextResponse.json({ batch_id: out.batchId, replayed: out.replayed, ...out.summary }, { headers: { "Cache-Control": "no-store" } });
}

export async function handleStatus(req: Request, injected?: Db): Promise<Response> {
  const db = injected ?? serviceDb();
  if (!db) return errorResponse(500, "server_error", "サーバー設定が未完了です");
  const g = await gate(req, db);
  if (g.err) return g.err;
  const batchId = new URL(req.url).searchParams.get("batch_id") ?? "";
  if (batchId.length < 1 || batchId.length > 100) return errorResponse(400, "validation_failed", "batch_id は1〜100文字です");
  const s = await batchStatus(db, g.auth.householdId, batchId);
  if (!s) return errorResponse(404, "not_found", "該当する受付結果がありません");
  return NextResponse.json(s, { headers: { "Cache-Control": "no-store" } });
}
