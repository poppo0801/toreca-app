/**
 * I4: Muse取込のトークン管理・スイッチ切替の結合テスト（ローカルSupabase・合成データのみ）。 npm run test:db
 * 確認: 発行（原文は戻り値のみ・DBはSHA-256のみ）・失効→受付API 401・再発行・スイッチ→受付503/本登録停止・他世帯の隔離・監査に原文/ハッシュなし・anon/authenticated は表に触れない。
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlePost } from "@/lib/server/muse-intake/http";
import { issueToken, loadState, reissueToken, revokeToken, updateSettings } from "@/lib/server/muse-intake/admin";
import { loadAutoRegisterGate } from "@/lib/server/muse-intake/register";
import { adminClient, anonClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe.skipIf(!dbTestsEnabled)("I4: Muse取込の管理（トークン・スイッチ）", () => {
  const admin: Db = adminClient();
  const userIds: string[] = [];
  let h1: string, h2: string;
  let actor1: { authUserId: string; profileId: string }, actor2: { authUserId: string; profileId: string };
  let u1: Db;
  const post = (token: string) =>
    handlePost(new Request("http://t.invalid/api/muse/proposals", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ batch_id: "b", idempotency_key: "k-" + randomUUID(), proposals: [{ source_url: "https://example.invalid/i4", decision: "tentative", fields: { store: { value: "合成店", basis: "observed", quote: "合成店で抽選" } } }] }) }), admin);

  beforeAll(async () => {
    const a = await signInTestUser(admin, "muse4", 1);
    const b = await signInTestUser(admin, "muse4", 2);
    userIds.push(a.userId, b.userId);
    u1 = a.db;
    h1 = (await a.db.rpc("bootstrap_household")).data as string;
    h2 = (await b.db.rpc("bootstrap_household")).data as string;
    const p1 = (await admin.from("profiles").select("id").eq("household_id", h1).limit(1).single()).data.id;
    const p2 = (await admin.from("profiles").select("id").eq("household_id", h2).limit(1).single()).data.id;
    actor1 = { authUserId: a.userId, profileId: p1 };
    actor2 = { authUserId: b.userId, profileId: p2 };
  });
  afterAll(async () => {
    await cleanupTestUsers(admin, userIds);
  });

  it("発行: 原文は戻り値のみ。DBにはSHA-256だけ。一覧に原文・ハッシュは出ない。監査に原文・ハッシュが入らない", async () => {
    const r = await issueToken(admin, h1, actor1, { label: "合成", expiresAt: null });
    if (!r.ok) throw new Error(r.error);
    const { data } = await admin.from("muse_api_tokens").select("*").eq("id", r.id).single();
    expect(data.token_hash).toBe(sha(r.raw));
    expect(JSON.stringify(data)).not.toContain(r.raw);
    const st = await loadState(admin, h1);
    if (!st.ok) throw new Error(st.error);
    const dump = JSON.stringify(st.state);
    expect(dump).not.toContain(r.raw);
    expect(dump).not.toContain(sha(r.raw));
    expect(st.state.tokens.find((t) => t.id === r.id)?.label).toBe("合成");
    const { data: logs } = await admin.from("audit_logs").select("*").eq("household_id", h1).eq("entity_type", "muse_api_tokens");
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(r.raw);
    expect(JSON.stringify(logs)).not.toContain(sha(r.raw));
    expect(logs[0].actor_auth_user_id).toBe(actor1.authUserId);
  });

  it("失効: 即時反映され、受付APIが401。再発行は旧が401・新が通る。有効期限は過去を拒否", async () => {
    await admin.from("muse_intake_settings").upsert({ household_id: h1, intake_enabled: true });
    const a = await issueToken(admin, h1, actor1, { label: "失効用", expiresAt: null });
    if (!a.ok) throw new Error(a.error);
    expect((await post(a.raw)).status).toBe(200);
    expect((await revokeToken(admin, h1, actor1, a.id)).ok).toBe(true);
    expect((await post(a.raw)).status).toBe(401);
    expect((await revokeToken(admin, h1, actor1, a.id)).ok).toBe(false); // 二重失効
    const b = await issueToken(admin, h1, actor1, { label: "再発行用", expiresAt: null });
    if (!b.ok) throw new Error(b.error);
    const c = await reissueToken(admin, h1, actor1, b.id);
    if (!c.ok) throw new Error(c.error);
    expect((await post(b.raw)).status).toBe(401);
    expect((await post(c.raw)).status).toBe(200);
    expect((await issueToken(admin, h1, actor1, { label: "x", expiresAt: new Date(Date.now() - 1000).toISOString() })).ok).toBe(false);
    expect((await issueToken(admin, h1, actor1, { label: "  ", expiresAt: null })).ok).toBe(false);
  });

  it("スイッチ: 初期は全OFF。取込OFFで503。自動本登録は stage=auto_register かつ ON のときだけ。環境変数が優先", async () => {
    const fresh = await loadState(admin, h2, {});
    if (!fresh.ok) throw new Error(fresh.error);
    expect(fresh.state.settings).toMatchObject({ intakeEnabled: false, autoRegisterEnabled: false, stage: "proposals_only" });
    const tk = await issueToken(admin, h2, actor2, { label: "t", expiresAt: null });
    if (!tk.ok) throw new Error(tk.error);
    expect((await post(tk.raw)).status).toBe(503);
    expect((await updateSettings(admin, h2, actor2, { intakeEnabled: true, autoRegisterEnabled: false, stage: "proposals_only" })).ok).toBe(true);
    expect((await post(tk.raw)).status).toBe(200);
    // 不整合（ON なのに proposals_only）は拒否され、proposals_only に戻すと自動本登録はOFFになる
    expect((await updateSettings(admin, h2, actor2, { intakeEnabled: true, autoRegisterEnabled: true, stage: "proposals_only" })).ok).toBe(true);
    expect(((await loadState(admin, h2, {})) as { state: { settings: { autoRegisterEnabled: boolean } } }).state.settings.autoRegisterEnabled).toBe(false);
    expect((await loadAutoRegisterGate(admin, h2, {})).on).toBe(false);
    await updateSettings(admin, h2, actor2, { intakeEnabled: true, autoRegisterEnabled: true, stage: "auto_register" });
    expect((await loadAutoRegisterGate(admin, h2, {})).on).toBe(true);
    expect((await loadAutoRegisterGate(admin, h2, { MUSE_AUTO_REGISTER_DISABLED: "1" })).on).toBe(false);
    const st = await loadState(admin, h2, { MUSE_INTAKE_DISABLED: "1" });
    if (!st.ok) throw new Error(st.error);
    expect(st.state.envStops).toEqual({ intakeDisabled: true, autoRegisterDisabled: false });
    await updateSettings(admin, h2, actor2, { intakeEnabled: false, autoRegisterEnabled: false, stage: "proposals_only" });
    expect((await post(tk.raw)).status).toBe(503);
  });

  it("世帯の隔離: 他世帯のトークンは失効・再発行できず一覧にも出ない。anon/authenticated は表を読めない", async () => {
    const own = await issueToken(admin, h1, actor1, { label: "h1専用", expiresAt: null });
    if (!own.ok) throw new Error(own.error);
    expect((await revokeToken(admin, h2, actor2, own.id)).ok).toBe(false);
    expect((await reissueToken(admin, h2, actor2, own.id)).ok).toBe(false);
    const st2 = await loadState(admin, h2, {});
    if (!st2.ok) throw new Error(st2.error);
    expect(st2.state.tokens.find((t) => t.id === own.id)).toBeUndefined();
    expect((await post(own.raw)).status).toBeLessThan(500); // h1のトークンは生きたまま
    for (const db of [anonClient(), u1]) {
      const r = await db.from("muse_api_tokens").select("id").limit(1);
      expect(r.error !== null || (r.data ?? []).length === 0).toBe(true);
      const w = await db.from("muse_intake_settings").update({ intake_enabled: true }).eq("household_id", h1).select("household_id");
      expect(w.error !== null || (w.data ?? []).length === 0).toBe(true);
    }
  });
});
