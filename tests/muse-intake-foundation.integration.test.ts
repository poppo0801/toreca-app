/**
 * I1: Muse取込の基盤DB（muse_api_tokens / muse_intake_batches / muse_intake_settings）の結合テスト（ローカルSupabase・合成データのみ）。
 *   npm run test:db
 * 確認: ①token_hash は64桁小文字16進のみ（原文を拒否）②失効・期限の判定に必要な列と制約 ③同一世帯の同じ idempotency_key は2件作れない（世帯が違えば共存）
 * ④設定の初期値は取込OFF・自動本登録OFF・proposals_only、自動本登録ONは auto_register 段階のみ ⑤他世帯・anon は参照も更新もできない。
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, anonClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表は生成型に無い場合がある
type Db = any;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe.skipIf(!dbTestsEnabled)("I1: Muse取込の基盤DB", () => {
  const admin: Db = adminClient();
  const anon: Db = anonClient();
  const userIds: string[] = [];
  let u1: Db;
  let u2: Db;
  let h1: string;
  let h2: string;

  const token = (hid: string, o: Record<string, unknown> = {}) => ({ household_id: hid, label: "合成テスト用", token_hash: sha(randomUUID()), ...o });
  const batch = (hid: string, key: string, o: Record<string, unknown> = {}) => ({ household_id: hid, batch_id: "b-" + key, idempotency_key: key, request_hash: sha(key), ...o });

  beforeAll(async () => {
    const a = await signInTestUser(admin, "muse1", 1);
    const b = await signInTestUser(admin, "muse1", 2);
    userIds.push(a.userId, b.userId);
    u1 = a.db;
    u2 = b.db;
    h1 = (await u1.rpc("bootstrap_household")).data as string;
    h2 = (await u2.rpc("bootstrap_household")).data as string;
  });
  afterAll(async () => {
    await cleanupTestUsers(admin, userIds);
  });

  it("①token_hash は64桁小文字16進だけ許可。原文らしき値・短い値・大文字・重複は拒否。原文を入れる列は無い", async () => {
    const ok = await admin.from("muse_api_tokens").insert(token(h1)).select("*").single();
    expect(ok.error).toBeNull();
    expect(Object.keys(ok.data).sort()).toEqual(["created_at", "created_by", "expires_at", "household_id", "id", "label", "last_used_at", "revoked_at", "scopes", "token_hash"]);
    expect(ok.data.scopes).toEqual(["proposals:write"]);
    for (const bad of ["tm_plain-token-value", "abc123", "A".repeat(64), "g".repeat(64), sha("x") + "0"]) {
      expect((await admin.from("muse_api_tokens").insert(token(h1, { token_hash: bad }))).error, bad).not.toBeNull();
    }
    expect((await admin.from("muse_api_tokens").insert(token(h2, { token_hash: ok.data.token_hash }))).error).not.toBeNull(); // unique
    expect((await admin.from("muse_api_tokens").insert(token(h1, { scopes: ["admin"] }))).error).not.toBeNull();
    expect((await admin.from("muse_api_tokens").insert(token(h1, { scopes: [] }))).error).not.toBeNull();
  });

  it("②失効・期限の列を保持できる。期限が作成日時以前のものは拒否", async () => {
    const now = Date.now();
    const rev = await admin.from("muse_api_tokens").insert(token(h1, { revoked_at: new Date(now).toISOString() })).select("*").single();
    expect(rev.error).toBeNull();
    expect(rev.data.revoked_at).not.toBeNull();
    const past = await admin.from("muse_api_tokens").insert(token(h1, { created_at: new Date(now - 7200_000).toISOString(), expires_at: new Date(now - 3600_000).toISOString() })).select("*").single();
    expect(past.error).toBeNull(); // 期限切れ（判定は I2）
    expect(new Date(past.data.expires_at).getTime()).toBeLessThan(now);
    const bad = await admin.from("muse_api_tokens").insert(token(h1, { created_at: new Date(now).toISOString(), expires_at: new Date(now - 1000).toISOString() }));
    expect(bad.error).not.toBeNull();
    expect((await admin.from("muse_api_tokens").select("last_used_at").eq("id", rev.data.id).single()).data.last_used_at).toBeNull();
  });

  it("③同じ世帯で同じ idempotency_key は2件作れない。世帯が違えば共存できる。ハッシュ形式・要約サイズも検査", async () => {
    const key = "idem-" + randomUUID();
    expect((await admin.from("muse_intake_batches").insert(batch(h1, key))).error).toBeNull();
    expect((await admin.from("muse_intake_batches").insert(batch(h1, key, { batch_id: "other" }))).error).not.toBeNull();
    expect((await admin.from("muse_intake_batches").insert(batch(h2, key))).error).toBeNull();
    expect((await admin.from("muse_intake_batches").insert(batch(h1, "k2-" + randomUUID(), { request_hash: "plain" }))).error).not.toBeNull();
    expect((await admin.from("muse_intake_batches").insert(batch(h1, "k3-" + randomUUID(), { result_summary: { big: "x".repeat(5000) } }))).error).not.toBeNull();
    expect((await admin.from("muse_intake_batches").insert(batch(h1, "k4-" + randomUUID(), { result_summary: [1] }))).error).not.toBeNull();
    expect((await admin.from("muse_intake_batches").insert(batch(h1, "k5-" + randomUUID(), { result_summary: { received: 3, registered: 0 } }))).error).toBeNull();
  });

  it("④設定の初期値は取込OFF・自動本登録OFF・proposals_only。自動本登録ONは auto_register 段階のみ", async () => {
    const ins = await admin.from("muse_intake_settings").insert({ household_id: h1 }).select("*").single();
    expect(ins.error).toBeNull();
    expect(ins.data).toMatchObject({ intake_enabled: false, auto_register_enabled: false, stage: "proposals_only" });
    expect((await admin.from("muse_intake_settings").insert({ household_id: h1 })).error).not.toBeNull(); // 世帯に1行
    expect((await admin.from("muse_intake_settings").update({ auto_register_enabled: true }).eq("household_id", h1)).error).not.toBeNull(); // proposals_only のままでは不可
    expect((await admin.from("muse_intake_settings").update({ stage: "unknown" }).eq("household_id", h1)).error).not.toBeNull();
    expect((await admin.from("muse_intake_settings").update({ stage: "auto_register", auto_register_enabled: true }).eq("household_id", h1)).error).toBeNull();
    // 段階を戻すなら自動本登録も同時にOFF
    expect((await admin.from("muse_intake_settings").update({ stage: "proposals_only" }).eq("household_id", h1)).error).not.toBeNull();
    expect((await admin.from("muse_intake_settings").update({ stage: "proposals_only", auto_register_enabled: false }).eq("household_id", h1)).error).toBeNull();
  });

  it("⑤他世帯・anon・自世帯の画面ログインも、トークン・バッチは参照も更新もできない。設定は自世帯のみ読めて、書き込みは不可", async () => {
    const t = (await admin.from("muse_api_tokens").insert(token(h1)).select("*").single()).data;
    const b = (await admin.from("muse_intake_batches").insert(batch(h1, "rls-" + randomUUID())).select("*").single()).data;
    await admin.from("muse_intake_settings").upsert({ household_id: h2, intake_enabled: true });

    for (const [who, c] of [["自世帯", u1], ["他世帯", u2], ["anon", anon]] as const) {
      for (const table of ["muse_api_tokens", "muse_intake_batches"]) {
        const r = await c.from(table).select("*");
        expect(r.data ?? [], `${who} ${table} select`).toHaveLength(0); // 権限なし（エラー）または0件
        expect((await c.from(table).insert(table === "muse_api_tokens" ? token(h1) : batch(h1, "x-" + randomUUID()))).error, `${who} ${table} insert`).not.toBeNull();
      }
      const upT = await c.from("muse_api_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", t.id).select("id");
      expect(upT.data ?? [], `${who} token update`).toHaveLength(0);
      expect((await c.from("muse_intake_batches").delete().eq("id", b.id).select("id")).data ?? []).toHaveLength(0);
    }
    // 管理者側では変更されていない
    expect((await admin.from("muse_api_tokens").select("revoked_at").eq("id", t.id).single()).data.revoked_at).toBeNull();
    expect((await admin.from("muse_intake_batches").select("id").eq("id", b.id)).data).toHaveLength(1);

    // 設定: 自世帯だけ読める。更新・追加・削除は誰もできない
    const mine = await u1.from("muse_intake_settings").select("household_id");
    expect((mine.data ?? []).map((r: { household_id: string }) => r.household_id)).toEqual([h1]);
    const theirs = await u2.from("muse_intake_settings").select("household_id");
    expect((theirs.data ?? []).map((r: { household_id: string }) => r.household_id)).toEqual([h2]);
    expect((await anon.from("muse_intake_settings").select("*")).data ?? []).toHaveLength(0);
    for (const [who, c, hid] of [["自世帯", u1, h1], ["他世帯", u2, h1], ["anon", anon, h1]] as const) {
      const up = await c.from("muse_intake_settings").update({ intake_enabled: true }).eq("household_id", hid).select("household_id");
      expect(up.data ?? [], `${who} settings update`).toHaveLength(0);
      expect((await c.from("muse_intake_settings").delete().eq("household_id", hid).select("household_id")).data ?? []).toHaveLength(0);
    }
    expect((await u1.from("muse_intake_settings").insert({ household_id: h1 })).error).not.toBeNull();
    expect((await admin.from("muse_intake_settings").select("intake_enabled").eq("household_id", h1).single()).data.intake_enabled).toBe(false);
  });
});
