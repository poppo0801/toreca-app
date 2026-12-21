/**
 * I3: Muse取込の自動本登録の結合テスト（ローカルSupabase・合成データのみ）。 npm run test:db
 * 確認: 十分基準の再検証（本登録／保留）・再送で二重登録なし・既存抽選との重複スキップ・自動本登録スイッチ（環境変数・DB・stage）・取り消し後の再送・マスターの曖昧さ（仮登録）。
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlePost } from "@/lib/server/muse-intake/http";
import { cancelMuseRegistration } from "@/lib/server/muse-intake/register";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const obs = (value: string, url = "https://shop.example.invalid/notice") => ({ value, basis: "observed", quote: "合成の引用", evidence_url: url });

describe.skipIf(!dbTestsEnabled)("I3: Muse取込の自動本登録", () => {
  const admin: Db = adminClient();
  const userIds: string[] = [];
  let hid: string;
  // レート制限（トークンごと1分10回）に当たらないよう、複数のトークンを順に使う
  const tokens = Array.from({ length: 6 }, () => "tm_" + randomUUID());
  let turn = 0;
  const CHAIN = "合成ストアI3";
  const PRODUCT = "合成商品I3";

  const post = (body: unknown) =>
    handlePost(new Request("http://t.invalid/api/muse/proposals", { method: "POST", headers: { authorization: `Bearer ${tokens[turn++ % tokens.length]}`, "content-type": "application/json" }, body: JSON.stringify(body) }), admin);
  const batch = (proposals: unknown[]) => ({ batch_id: "b-" + randomUUID(), idempotency_key: randomUUID(), proposals });
  const good = (path: string, over: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) => ({
    source_url: `https://shop.example.invalid/${path}`,
    decision: "register",
    apply_unit: "one_form_one",
    apply_unit_basis: "observed",
    fields: { product: obs(PRODUCT), store: obs(CHAIN), deadline: obs("2099-01-20 23:59"), apply_method: obs("web"), sales_channel: obs("online"), ...fields },
    ...over,
  });
  const send = async (p: unknown[]) => {
    const r = await post(batch(p));
    expect(r.status).toBe(200);
    return (await r.json()) as { accepted: number; unchanged: number; superseded: number; rejected: unknown[]; registration: { registered: number; provisional: number; held: number; skipped: number } };
  };
  const lotteryCount = async () => (await admin.from("lotteries").select("id", { count: "exact", head: true }).eq("household_id", hid)).count as number;
  const setSwitch = (o: { auto_register_enabled: boolean; stage: string }) => admin.from("muse_intake_settings").upsert({ household_id: hid, intake_enabled: true, ...o });
  const candOf = async (path: string) => (await admin.from("collection_candidates").select("id,status,lottery_id,draft").eq("household_id", hid).eq("dedupe_key", path.startsWith("x:") ? path : `https://shop.example.invalid/${path}`).single()).data;
  const proposalOf = async (candidateId: string) => (await admin.from("registration_proposals").select("proposal_key,version,verified,held_reasons").eq("candidate_id", candidateId).is("superseded_at", null).single()).data;

  beforeAll(async () => {
    const u = await signInTestUser(admin, "muse3", 1);
    userIds.push(u.userId);
    hid = (await u.db.rpc("bootstrap_household")).data as string;
    await admin.from("muse_api_tokens").insert(tokens.map((tk) => ({ household_id: hid, label: "合成", token_hash: sha(tk) })));
    await admin.from("chains").insert({ household_id: hid, name: CHAIN });
    await admin.from("products").insert({ household_id: hid, official_name: PRODUCT, packs_per_box: 20 });
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
  });
  afterAll(async () => {
    delete process.env.MUSE_AUTO_REGISTER_DISABLED;
    await cleanupTestUsers(admin, userIds);
  });

  it("基準を満たす案件は本登録され、根拠proposal・登録主体・時刻が辿れる。再送で二重登録しない", async () => {
    const before = await lotteryCount();
    const r1 = await send([good("ok1")]);
    expect(r1.registration).toEqual({ registered: 1, provisional: 0, held: 0, skipped: 0 });
    expect(await lotteryCount()).toBe(before + 1);
    const c = await candOf("ok1");
    expect(c.status).toBe("auto_registered");
    expect(c.lottery_id).toBeTruthy();
    const p = await proposalOf(c.id);
    expect(p.verified).toBe(true);
    const rec = c.draft.museAuto[p.proposal_key];
    expect(rec).toMatchObject({ action: "registered", by: "muse_auto", lotteryId: c.lottery_id, version: p.version });
    expect(rec.at).toBeTruthy();
    const lot = (await admin.from("lotteries").select("source_kind,registration_path,auto_dedupe_key,archived_at").eq("id", c.lottery_id).single()).data;
    expect(lot).toMatchObject({ source_kind: "auto", registration_path: "auto", archived_at: null });
    expect(lot.auto_dedupe_key).toBeTruthy();
    // 同一案件の再送（別の冪等キー）: 提案は unchanged、登録は増えない（登録済み候補としてスキップ）
    const r2 = await send([good("ok1")]);
    expect(r2).toMatchObject({ accepted: 0, unchanged: 1 });
    expect(r2.registration).toEqual({ registered: 0, provisional: 0, held: 0, skipped: 1 });
    expect(await lotteryCount()).toBe(before + 1);
  });

  it("既存抽選と重なる案件（auto_dedupe_key一致）は再登録せずスキップ。登録済み候補として記録する", async () => {
    const before = await lotteryCount();
    const r = await send([good("dup-other-url")]); // 別URL・別候補だが 系列・商品・店舗・締切が同じ
    expect(r.registration).toEqual({ registered: 0, provisional: 0, held: 0, skipped: 1 });
    expect(await lotteryCount()).toBe(before);
    const c = await candOf("dup-other-url");
    expect(c.status).toBe("duplicate");
    expect(c.lottery_id).toBeTruthy();
    expect(Object.values(c.draft.museAuto)[0]).toMatchObject({ action: "duplicate_skipped", by: "muse_auto" });
  });

  it("基準を満たさない案件（必須項目欠落・X投稿のみ・url_missing・根拠が観測でない）は本登録されず保留になる。held_reasonsと検証結果が残る", async () => {
    const before = await lotteryCount();
    const noDeadline = good("miss-deadline", { fields: { product: obs(PRODUCT), store: obs(CHAIN), apply_method: obs("web"), sales_channel: obs("online") } });
    const x = "https://x.com/synthetic/status/42";
    const xOnly = good("x-only", { source_url: x, x_post_id: "42", fields: Object.fromEntries(Object.entries(good("x").fields).map(([k, f]) => [k, { ...(f as object), evidence_url: x }])) });
    const noUrl = { x_post_id: "43", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed", fields: good("n").fields };
    const inferred = good("inferred", { apply_unit_basis: "inferred" });
    const r = await send([noDeadline, xOnly, noUrl, inferred]);
    expect(r.registration).toEqual({ registered: 0, provisional: 0, held: 4, skipped: 0 });
    expect(await lotteryCount()).toBe(before);
    const p1 = await proposalOf((await candOf("miss-deadline")).id);
    expect(p1.verified).toBe(false);
    expect(p1.held_reasons).toContain("srv_missing:deadline");
    expect((await proposalOf((await candOf("x:42")).id)).held_reasons).toContain("srv_x_only_source");
    expect((await proposalOf((await candOf("inferred")).id)).held_reasons).toContain("srv_not_observed:apply_unit");
    const nu = (await admin.from("collection_candidates").select("id").eq("household_id", hid).eq("dedupe_key", "x:43").single()).data;
    expect((await proposalOf(nu.id)).held_reasons).toContain("srv_url_missing");
  });

  it("Museが tentative なら仮登録（lotteries に書かない）。exclude は件数に数えない", async () => {
    const before = await lotteryCount();
    const r = await send([good("tent", { decision: "tentative" }), good("excl", { decision: "exclude" })]);
    expect(r.registration).toEqual({ registered: 0, provisional: 1, held: 0, skipped: 0 });
    expect(await lotteryCount()).toBe(before);
  });

  it("自動本登録スイッチ: 環境変数・DB設定OFF・stage=proposals_only のそれぞれで本登録だけ止まり、受付は続く", async () => {
    const before = await lotteryCount();
    const item = (n: string) => good(n, {}, { deadline: obs("2099-02-20 23:59") });
    process.env.MUSE_AUTO_REGISTER_DISABLED = "1";
    try {
      const a = await send([item("sw-env")]);
      expect(a).toMatchObject({ accepted: 1 });
      expect(a.registration.held).toBe(1);
    } finally {
      delete process.env.MUSE_AUTO_REGISTER_DISABLED;
    }
    await setSwitch({ auto_register_enabled: false, stage: "auto_register" });
    const b = await send([item("sw-db")]);
    expect(b).toMatchObject({ accepted: 1 });
    expect(b.registration.held).toBe(1);
    await setSwitch({ auto_register_enabled: false, stage: "proposals_only" });
    const c = await send([item("sw-stage")]);
    expect(c).toMatchObject({ accepted: 1 });
    expect(c.registration.held).toBe(1);
    expect(await lotteryCount()).toBe(before);
    // 提案は保存されている（受付は続く）
    for (const n of ["sw-env", "sw-db", "sw-stage"]) expect((await proposalOf((await candOf(n)).id)).verified).toBe(true);
    // スイッチを戻して同じ案件を再送すると、そのとき本登録される（提案は unchanged）
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
    const d = await send([item("sw-env")]);
    expect(d).toMatchObject({ unchanged: 1 });
    expect(d.registration.registered).toBe(1);
    expect(await lotteryCount()).toBe(before + 1);
  });

  it("取り消し: 抽選はアーカイブ（物理削除しない）され除外記録が残る。同じ案件を再送しても再登録されない", async () => {
    const r = await send([good("to-cancel", {}, { deadline: obs("2099-03-20 23:59") })]);
    expect(r.registration.registered).toBe(1);
    const c = await candOf("to-cancel");
    const p = await proposalOf(c.id);
    const before = await lotteryCount();
    const res = await cancelMuseRegistration(admin, hid, c.id, p.proposal_key, { reason: "合成テストの誤登録" });
    expect(res).toMatchObject({ ok: true, alreadyCancelled: false });
    const lot = (await admin.from("lotteries").select("archived_at,exclusion_reason_code").eq("id", c.lottery_id).single()).data;
    expect(lot.archived_at).not.toBeNull();
    expect(lot.exclusion_reason_code).toBe("wrong_info");
    expect((await admin.from("lottery_exclusions").select("id").eq("lottery_id", c.lottery_id)).data).toHaveLength(1);
    expect(await cancelMuseRegistration(admin, hid, c.id, p.proposal_key)).toMatchObject({ ok: true, alreadyCancelled: true });
    // 同一内容の再送・内容を変えた再送（新しい版）のどちらも再登録しない
    const again = await send([good("to-cancel", {}, { deadline: obs("2099-03-20 23:59") })]);
    expect(again.registration).toEqual({ registered: 0, provisional: 0, held: 0, skipped: 1 });
    const changed = await send([good("to-cancel", {}, { deadline: obs("2099-03-21 23:59") })]);
    expect(changed).toMatchObject({ superseded: 1 });
    expect(changed.registration.registered).toBe(0);
    expect(await lotteryCount()).toBe(before);
    expect((await candOf("to-cancel")).draft.museAuto[p.proposal_key].action).toBe("cancelled");
  });

  it("マスターが曖昧（同名の系列が複数）なら仮登録として残し、本登録しない", async () => {
    await admin.from("chains").insert([{ household_id: hid, name: "曖昧ストアI3" }, { household_id: hid, name: "曖昧ストアI3 " }]);
    const before = await lotteryCount();
    const r = await send([good("amb", {}, { store: obs("曖昧ストアI3"), deadline: obs("2099-04-20 23:59") })]);
    expect(r.registration.registered).toBe(0);
    expect(r.registration.provisional + r.registration.held).toBe(1);
    expect(await lotteryCount()).toBe(before);
  });

  it("バッチ監査: 件数内訳が受付結果に保存され、再送の応答でも返る（提案本文・URLは含まない）", async () => {
    const body = batch([good("audit", {}, { deadline: obs("2099-05-20 23:59") }), good("audit-miss", {}, { deadline: obs("2000-01-01") })]);
    const r1 = await (await post(body)).json();
    expect(r1.registration).toEqual({ registered: 1, provisional: 0, held: 1, skipped: 0 });
    const r2 = await (await post(body)).json();
    expect(r2).toMatchObject({ replayed: true, registration: { registered: 1, held: 1 } });
    const saved = (await admin.from("muse_intake_batches").select("result_summary").eq("household_id", hid).eq("idempotency_key", body.idempotency_key).single()).data;
    expect(JSON.stringify(saved.result_summary)).not.toContain("shop.example.invalid");
  });
});
