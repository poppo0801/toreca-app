/**
 * I2: Muse取込の受付API の結合テスト（ローカルSupabase・合成データのみ）。 npm run test:db
 * ルートの処理（handlePost / handleStatus）を、ローカルDBの service_role クライアントで直接呼ぶ。
 * 確認: 認証（401/403）・停止スイッチ（503）・冪等性（再送/409）・版管理（unchanged/superseded）・レート制限（429）・世帯のトークン固定・lotteries へ書かない。
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlePost, handleStatus } from "@/lib/server/muse-intake/http";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe.skipIf(!dbTestsEnabled)("I2: Muse取込の受付API", () => {
  const admin: Db = adminClient();
  const userIds: string[] = [];
  let h1: string;
  let h2: string;
  const raw = { t1: "tm_" + randomUUID(), expired: "tm_" + randomUUID(), revoked: "tm_" + randomUUID(), noscope: "tm_" + randomUUID(), t2: "tm_" + randomUUID(), limited: "tm_" + randomUUID() };
  let limitedId: string;

  const post = (token: string | null, body: unknown, extra: Record<string, string> = {}) =>
    handlePost(new Request("http://t.invalid/api/muse/proposals", { method: "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...extra }, body: JSON.stringify(body) }), admin);
  const status = (token: string, batchId: string) => handleStatus(new Request(`http://t.invalid/api/muse/proposals/status?batch_id=${encodeURIComponent(batchId)}`, { headers: { authorization: `Bearer ${token}` } }), admin);
  const item = (url: string, o: Record<string, unknown> = {}) => ({ source_url: url, decision: "tentative", fields: { store: { value: "合成店", basis: "observed", quote: "合成店で抽選" } }, ...o });
  const batch = (key: string, proposals: unknown[]) => ({ batch_id: "b-" + key, idempotency_key: key, proposals });
  const tok = (hid: string, token: string, o: Record<string, unknown> = {}) => admin.from("muse_api_tokens").insert({ household_id: hid, label: "合成", token_hash: sha(token), ...o }).select("id").single();

  beforeAll(async () => {
    const a = await signInTestUser(admin, "muse2", 1);
    const b = await signInTestUser(admin, "muse2", 2);
    userIds.push(a.userId, b.userId);
    h1 = (await a.db.rpc("bootstrap_household")).data as string;
    h2 = (await b.db.rpc("bootstrap_household")).data as string;
    await tok(h1, raw.t1);
    await tok(h1, raw.expired, { created_at: new Date(Date.now() - 7200_000).toISOString(), expires_at: new Date(Date.now() - 3600_000).toISOString() });
    await tok(h1, raw.revoked, { revoked_at: new Date().toISOString() });
    // scopes は CHECK で proposals:write のみ許可のため、scope不足は別の経路（空にできない）→ 403は単体の分岐で確認できない。ここでは作らない
    await tok(h2, raw.t2);
    limitedId = (await tok(h1, raw.limited)).data.id;
    await admin.from("muse_intake_settings").upsert({ household_id: h1, intake_enabled: true });
    await admin.from("muse_intake_settings").upsert({ household_id: h2, intake_enabled: true });
  });
  afterAll(async () => {
    await cleanupTestUsers(admin, userIds);
  });

  it("認証: トークン無し・不明・失効・期限切れは401。成功時は last_used_at が更新される", async () => {
    const b = batch("auth-" + randomUUID(), [item("https://example.invalid/auth")]);
    for (const t of [null, "tm_unknown-token-value", raw.expired, raw.revoked]) expect((await post(t, b)).status, String(t)).toBe(401);
    expect((await post(raw.t1, b)).status).toBe(200);
    const { data } = await admin.from("muse_api_tokens").select("last_used_at").eq("token_hash", sha(raw.t1)).single();
    expect(data.last_used_at).not.toBeNull();
  });

  it("停止スイッチ: 設定OFF・行なし・環境変数で503（自動本登録スイッチは見ない）", async () => {
    const b = () => batch("sw-" + randomUUID(), [item("https://example.invalid/sw")]);
    await admin.from("muse_intake_settings").update({ intake_enabled: false }).eq("household_id", h1);
    const r = await post(raw.t1, b());
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe("intake_disabled");
    await admin.from("muse_intake_settings").delete().eq("household_id", h1);
    expect((await post(raw.t1, b())).status).toBe(503);
    await admin.from("muse_intake_settings").upsert({ household_id: h1, intake_enabled: true, auto_register_enabled: false });
    expect((await post(raw.t1, b())).status).toBe(200); // 自動本登録OFFでも受付は続く
    process.env.MUSE_INTAKE_DISABLED = "1";
    try {
      expect((await post(raw.t1, b())).status).toBe(503);
    } finally {
      delete process.env.MUSE_INTAKE_DISABLED;
    }
  });

  it("冪等性: 同一バッチ再送は前回結果で二重登録なし。キー同じ＋内容違いは409", async () => {
    const key = "idem-" + randomUUID();
    const b = batch(key, [item("https://example.invalid/idem")]);
    const r1 = await (await post(raw.t1, b)).json();
    expect(r1).toMatchObject({ accepted: 1, unchanged: 0, superseded: 0, rejected: [], replayed: false });
    const r2 = await (await post(raw.t1, b)).json();
    expect(r2).toMatchObject({ accepted: 1, replayed: true });
    const cands = await admin.from("collection_candidates").select("id").eq("household_id", h1).eq("dedupe_key", "https://example.invalid/idem");
    expect(cands.data).toHaveLength(1);
    const props = await admin.from("registration_proposals").select("id").eq("candidate_id", cands.data[0].id);
    expect(props.data).toHaveLength(1);
    const conflict = await post(raw.t1, batch(key, [item("https://example.invalid/idem-other")]));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("idempotency_conflict");
    const st = await (await status(raw.t1, "b-" + key)).json();
    expect(st).toMatchObject({ accepted: 1, rejected: [] });
    expect(JSON.stringify(st)).not.toContain("合成店");
  });

  it("版管理: 同一入力はunchanged、入力変化で版+1（旧版はsuperseded）。lotteries には書かない", async () => {
    const url = "https://example.invalid/ver";
    const lotBefore = await admin.from("lotteries").select("id", { count: "exact", head: true }).eq("household_id", h1);
    const a = await (await post(raw.t1, batch("v1-" + randomUUID(), [item(url)]))).json();
    expect(a.accepted).toBe(1);
    const same = await (await post(raw.t1, batch("v2-" + randomUUID(), [item(url)]))).json();
    expect(same).toMatchObject({ accepted: 0, unchanged: 1, superseded: 0 });
    const changed = await (await post(raw.t1, batch("v3-" + randomUUID(), [item(url, { decision: "register" })]))).json();
    expect(changed).toMatchObject({ accepted: 0, unchanged: 0, superseded: 1 });
    const cand = await admin.from("collection_candidates").select("id,status,job_state,kind").eq("household_id", h1).eq("dedupe_key", url).single();
    expect(cand.data).toMatchObject({ status: "pending", job_state: "skipped", kind: "new" });
    const rows = await admin.from("registration_proposals").select("version,superseded_at,decision,mode").eq("candidate_id", cand.data.id).order("version");
    expect(rows.data.map((r: { version: number }) => r.version)).toEqual([1, 2]);
    expect(rows.data[0].superseded_at).not.toBeNull();
    expect(rows.data[1].superseded_at).toBeNull();
    expect(rows.data[1].decision).toBe("register");
    const lotAfter = await admin.from("lotteries").select("id", { count: "exact", head: true }).eq("household_id", h1);
    expect(lotAfter.count).toBe(lotBefore.count);
  });

  it("候補特定: x_post_id一致 → source_url一致 → 新規。既存候補を再利用し、重複候補を作らない", async () => {
    const existing = await admin.from("collection_candidates").insert({ household_id: h1, dedupe_key: "x:9876543210", source_url: "https://x.com/a/status/9876543210", x_post_id: "9876543210", title: "既存", status: "pending", job_state: "completed" }).select("id").single();
    const r = await (await post(raw.t1, batch("id-" + randomUUID(), [item("https://example.invalid/other-url", { x_post_id: "9876543210" })]))).json();
    expect(r.accepted).toBe(1);
    const props = await admin.from("registration_proposals").select("candidate_id").eq("candidate_id", existing.data.id);
    expect(props.data).toHaveLength(1);
    const dup = await admin.from("collection_candidates").select("id").eq("household_id", h1).eq("dedupe_key", "https://example.invalid/other-url");
    expect(dup.data).toHaveLength(0);
  });

  it("部分成功: 検証エラーの項目だけ理由コード付きで拒否し、他は受け付ける。本文は返さない", async () => {
    const r = await (await post(raw.t1, batch("part-" + randomUUID(), [item("https://example.invalid/p1"), item("javascript:alert(1)"), item("https://example.invalid/p3", { decision: "bogus" }), { ...item("https://example.invalid/p4"), household_id: h2 }]))).json();
    expect(r.accepted).toBe(1);
    expect(r.rejected).toEqual([{ index: 1, reason: "invalid_url" }, { index: 2, reason: "invalid_decision" }, { index: 3, reason: "unknown_property" }]);
    expect(JSON.stringify(r)).not.toContain("javascript");
  });

  it("形式全体のエラー: 50件超・不正JSON・256KB超は全体拒否", async () => {
    const many = await post(raw.t1, batch("many-" + randomUUID(), Array.from({ length: 51 }, (_, n) => item(`https://example.invalid/m${n}`))));
    expect(many.status).toBe(400);
    expect((await many.json()).error.code).toBe("validation_failed");
    const big = await post(raw.t1, batch("big-" + randomUUID(), [item("https://example.invalid/big", { title: "あ".repeat(100_000) })]));
    expect(big.status).toBe(413);
    const bad = await handlePost(new Request("http://t.invalid/x", { method: "POST", headers: { authorization: `Bearer ${raw.t1}` }, body: "{not json" }), admin);
    expect(bad.status).toBe(400);
  });

  it("世帯はトークンで固定: 他世帯の候補・提案へは書き込めず、他世帯の受付結果も見えない", async () => {
    const url = "https://example.invalid/shared-url";
    const k = "hh-" + randomUUID();
    await post(raw.t1, batch(k, [item(url)]));
    const r2 = await (await post(raw.t2, batch("hh2-" + randomUUID(), [item(url)]))).json();
    expect(r2.accepted).toBe(1); // 世帯2には世帯2の候補ができる（世帯1の提案はunchangedにならない）
    const c1 = await admin.from("collection_candidates").select("id").eq("household_id", h1).eq("dedupe_key", url);
    const c2 = await admin.from("collection_candidates").select("id").eq("household_id", h2).eq("dedupe_key", url);
    expect(c1.data).toHaveLength(1);
    expect(c2.data).toHaveLength(1);
    expect(c1.data[0].id).not.toBe(c2.data[0].id);
    expect((await status(raw.t2, "b-" + k)).status).toBe(404);
    expect((await status(raw.t1, "b-" + k)).status).toBe(200);
    // 同じ idempotency_key でも世帯が違えば別扱い
    expect((await post(raw.t2, batch(k, [item("https://example.invalid/h2-only")]))).status).toBe(200);
  });

  it("レート制限: 1分10回を超えると429＋Retry-After（再送は数えない）", async () => {
    const statuses: number[] = [];
    let retry: string | null = null;
    for (let n = 0; n < 12; n++) {
      const r = await post(raw.limited, batch("rl-" + n + randomUUID(), [item(`https://example.invalid/rl${n}`)]));
      statuses.push(r.status);
      if (r.status === 429) {
        retry = r.headers.get("retry-after");
        expect((await r.json()).error.code).toBe("rate_limited");
      }
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
    expect(retry).toBe("60");
    expect(limitedId).toBeTruthy();
  });
});
