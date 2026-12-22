/**
 * I6: Muse取込の通し検証の結合テスト（ローカルSupabase・合成データのみ。本番へは接続しない）。 npm run test:db
 * 既存のI2〜I5テストで個別に確認済みの部分は重ねず、通しで不足していた点だけを確認する:
 *   ① 収集JSON相当のバッチ → 受付 → 本登録／仮登録／保留 → 情報追加の再送で昇格 → 記録（museAuto・バッチ要約・照会API）の確認
 *   ② 停止スイッチ二系統（取込OFF=503／自動本登録OFF=本登録だけ停止）が同じ世帯で順に切り替わっても受付・仮登録が続く
 *   ③ 誤登録の取り消し後の再送で再登録されない／保留解消（approve_with_edits）で1件だけ登録・再承認で二重登録なし
 *   ④ Egress概算の実測（呼び出し数・読み書き行数・応答サイズ）。読み取りの種類を表ごとに集計して出力する
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlePost, handleStatus } from "@/lib/server/muse-intake/http";
import { cancelMuseRegistration } from "@/lib/server/muse-intake/register";
import { resolveMuseProposal } from "@/lib/server/muse-intake/resolve";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/notice" });

interface Stat { calls: number; rows: number; head: number }
/** 表ごとの読み書きを数える薄い包み（計測用。本体の挙動は変えない）。書き込みの行数は送信した行数、読み取りの行数は返った行数 */
function counted(db: Db, stats: Record<string, Stat>): Db {
  const bump = (key: string, rows: number, head = false) => {
    const s = (stats[key] ??= { calls: 0, rows: 0, head: 0 });
    s.calls++;
    s.rows += rows;
    if (head) s.head++;
  };
  const wrap = (builder: Db, table: string, st: { verb: string; sent: number; head: boolean }): Db =>
    new Proxy(builder, {
      get(target, prop, recv) {
        if (prop === "then") {
          return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
            target.then((r: { data?: unknown; count?: number | null }) => {
              const returned = Array.isArray(r?.data) ? r.data.length : r?.data ? 1 : 0;
              bump(`${st.verb}:${table}`, st.verb === "select" ? returned : st.sent, st.head);
              return res ? res(r) : r;
            }, rej);
        }
        const v = Reflect.get(target, prop, recv);
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          if (prop === "insert" || prop === "update" || prop === "upsert" || prop === "delete") {
            st.verb = String(prop);
            st.sent = Array.isArray(args[0]) ? args[0].length : 1;
          }
          if (prop === "select" && (args[1] as { head?: boolean } | undefined)?.head) st.head = true;
          const out = v.apply(target, args);
          return out && typeof out.then === "function" ? wrap(out, table, st) : out;
        };
      },
    });
  return new Proxy(db, {
    get(target, prop, recv) {
      if (prop === "from") return (name: string) => wrap(target.from(name), name, { verb: "select", sent: 0, head: false });
      if (prop === "rpc") return (fn: string, a: unknown) => wrap(target.rpc(fn, a), `rpc:${fn}`, { verb: "rpc", sent: 1, head: false });
      return Reflect.get(target, prop, recv);
    },
  });
}

describe.skipIf(!dbTestsEnabled)("I6: Muse取込の通し検証", () => {
  const admin: Db = adminClient();
  const userIds: string[] = [];
  const tokens = Array.from({ length: 12 }, () => "tm_" + randomUUID());
  let turn = 0;
  let hid: string;
  let u: Awaited<ReturnType<typeof signInTestUser>>;
  let adminProfile: string;
  const CHAIN = "合成ストアI6";
  const PRODUCT = "合成商品I6";

  const req = (token: string, body: unknown) => new Request("http://t.invalid/api/muse/proposals", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const batch = (proposals: unknown[], key = randomUUID()) => ({ batch_id: "b-" + key, idempotency_key: key, proposals });
  const post = (body: unknown, db: Db = admin) => handlePost(req(tokens[turn++ % tokens.length], body), db);
  const send = async (proposals: unknown[]) => {
    const r = await post(batch(proposals));
    expect(r.status).toBe(200);
    return (await r.json()) as { accepted: number; unchanged: number; superseded: number; rejected: unknown[]; registration: { registered: number; provisional: number; held: number; skipped: number } };
  };
  // 案件ごとに締切を変える（系列・商品・店舗・締切が同じだと auto_dedupe_key 重複として登録されないため）
  const days = new Map<string, number>();
  const deadlineOf = (path: string) => {
    if (!days.has(path)) days.set(path, days.size + 1);
    const n = days.get(path) as number;
    return `2099-${String(1 + Math.floor((n - 1) / 28)).padStart(2, "0")}-${String(1 + ((n - 1) % 28)).padStart(2, "0")} 23:59`;
  };
  const full = (path: string, over: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) => ({
    source_url: `https://shop.example.invalid/${path}`, decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed",
    fields: { product: obs(PRODUCT), store: obs(CHAIN), deadline: obs(deadlineOf(path)), apply_method: obs("web"), sales_channel: obs("online"), ...fields },
    ...over,
  });
  const noDeadline = (path: string) => {
    const f = full(path);
    delete (f.fields as Record<string, unknown>).deadline;
    return f;
  };
  const setSwitch = (o: { intake_enabled?: boolean; auto_register_enabled: boolean; stage: string }) => admin.from("muse_intake_settings").upsert({ household_id: hid, intake_enabled: true, ...o });
  const lotteryCount = async () => (await admin.from("lotteries").select("id", { count: "exact", head: true }).eq("household_id", hid)).count as number;
  const candOf = async (path: string) => (await admin.from("collection_candidates").select("id,status,lottery_id,draft").eq("household_id", hid).eq("dedupe_key", `https://shop.example.invalid/${path}`).single()).data;
  const propOf = async (candidateId: string) => (await admin.from("registration_proposals").select("id,proposal_key,version,verified,held_reasons").eq("candidate_id", candidateId).is("superseded_at", null).single()).data;

  beforeAll(async () => {
    u = await signInTestUser(admin, "muse6", 1);
    userIds.push(u.userId);
    hid = (await u.db.rpc("bootstrap_household")).data as string;
    await admin.from("muse_api_tokens").insert(tokens.map((tk) => ({ household_id: hid, label: "合成", token_hash: sha(tk) })));
    await admin.from("chains").insert({ household_id: hid, name: CHAIN });
    await admin.from("products").insert({ household_id: hid, official_name: PRODUCT, packs_per_box: 20 });
    const profs = (await admin.from("profiles").select("id").eq("household_id", hid).order("created_at")).data as { id: string }[];
    adminProfile = profs[0].id;
    await admin.from("profiles").update({ is_admin: true }).eq("id", adminProfile);
  });
  afterAll(async () => {
    delete process.env.MUSE_INTAKE_DISABLED;
    delete process.env.MUSE_AUTO_REGISTER_DISABLED;
    await cleanupTestUsers(admin, userIds);
  });

  it("① 通し: 十分=本登録／不十分=保留／tentative=仮登録 → 同一バッチ再送で二重なし → 情報追加の再送で昇格 → 記録が辿れる", async () => {
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
    const before = await lotteryCount();
    const body = batch([full("e2e-ok"), noDeadline("e2e-insufficient"), full("e2e-tent", { decision: "tentative" }), full("e2e-excl", { decision: "exclude" })]);
    const r1 = await (await post(body)).json();
    expect(r1).toMatchObject({ replayed: false, accepted: 4, registration: { registered: 1, provisional: 1, held: 1, skipped: 0 } });
    expect(await lotteryCount()).toBe(before + 1);
    // 同一バッチ（同じ idempotency_key・同じ内容）の再送: 前回結果を返し、書き込みなし
    const r2 = await (await post(body)).json();
    expect(r2).toMatchObject({ replayed: true, registration: { registered: 1, provisional: 1, held: 1 } });
    expect(await lotteryCount()).toBe(before + 1);
    // 別キーの同一案件再送: 提案は unchanged、登録は増えない
    const r3 = await send([full("e2e-ok")]);
    expect(r3).toMatchObject({ accepted: 0, unchanged: 1, registration: { registered: 0, skipped: 1 } });
    expect(await lotteryCount()).toBe(before + 1);

    // 不十分な案件は保留（理由コード付き）。lotteries には出ない
    const insuf = await candOf("e2e-insufficient");
    const p1 = await propOf(insuf.id);
    expect(p1).toMatchObject({ verified: false, version: 1 });
    expect(p1.held_reasons).toContain("srv_missing:deadline");
    expect(insuf.lottery_id).toBeNull();

    // 情報追加（締切を観測した値で追加）して再送 → 版2・旧版はsuperseded・本登録に昇格（1件だけ）
    const up = await send([full("e2e-insufficient")]);
    expect(up).toMatchObject({ accepted: 0, superseded: 1, registration: { registered: 1, held: 0 } });
    expect(await lotteryCount()).toBe(before + 2);
    const promoted = await candOf("e2e-insufficient");
    const p2 = await propOf(promoted.id);
    expect(p2).toMatchObject({ verified: true, version: 2 });
    const old = (await admin.from("registration_proposals").select("version,superseded_at").eq("candidate_id", promoted.id).eq("version", 1).single()).data;
    expect(old.superseded_at).not.toBeNull();
    // 昇格後の再送（同一内容）で二重登録なし
    expect(await send([full("e2e-insufficient")])).toMatchObject({ unchanged: 1, registration: { registered: 0, skipped: 1 } });
    expect(await lotteryCount()).toBe(before + 2);

    // 通知相当の記録: 候補の museAuto（主体・時刻・根拠版）・バッチ要約（件数内訳）・照会API。本文・URLは含まない
    expect(promoted.status).toBe("auto_registered");
    expect(promoted.draft.museAuto[p2.proposal_key]).toMatchObject({ action: "registered", by: "muse_auto", version: 2, lotteryId: promoted.lottery_id });
    const saved = (await admin.from("muse_intake_batches").select("result_summary").eq("household_id", hid).eq("idempotency_key", body.idempotency_key).single()).data;
    expect(saved.result_summary.registration).toEqual({ registered: 1, provisional: 1, held: 1, skipped: 0 });
    expect(JSON.stringify(saved.result_summary)).not.toContain("shop.example.invalid");
    const st = await handleStatus(new Request(`http://t.invalid/api/muse/proposals/status?batch_id=${encodeURIComponent(body.batch_id)}`, { headers: { authorization: `Bearer ${tokens[0]}` } }), admin);
    expect(st.status).toBe(200);
    expect(await st.json()).toMatchObject({ accepted: 4, registration: { registered: 1, provisional: 1, held: 1 } });
  });

  it("② 停止スイッチ: 取込OFF=503（環境変数・DB設定）／自動本登録OFF=本登録だけ停止し受付・仮登録は続く。戻すと再送で本登録", async () => {
    const before = await lotteryCount();
    const probe = () => post(batch([full("sw-probe")]));
    // 取込OFF（DB設定）
    await setSwitch({ intake_enabled: false, auto_register_enabled: true, stage: "auto_register" });
    expect((await probe()).status).toBe(503);
    // 取込OFF（環境変数。DB設定がONでも停止）
    await setSwitch({ intake_enabled: true, auto_register_enabled: true, stage: "auto_register" });
    process.env.MUSE_INTAKE_DISABLED = "1";
    try {
      expect((await probe()).status).toBe(503);
    } finally {
      delete process.env.MUSE_INTAKE_DISABLED;
    }
    expect(await lotteryCount()).toBe(before); // 503では何も書かれない
    expect((await admin.from("collection_candidates").select("id").eq("household_id", hid).eq("dedupe_key", "https://shop.example.invalid/sw-probe")).data).toHaveLength(0);
    // 自動本登録OFF（DB設定・stage の両系統）: 受付と仮登録は続き、本登録だけ止まる
    for (const sw of [{ auto_register_enabled: false, stage: "auto_register" }, { auto_register_enabled: true, stage: "proposals_only" }]) {
      await setSwitch(sw);
      const r = await send([full(`sw-${sw.stage}-${sw.auto_register_enabled}`), full(`sw-t-${sw.stage}-${sw.auto_register_enabled}`, { decision: "tentative" })]);
      expect(r).toMatchObject({ accepted: 2, registration: { registered: 0, provisional: 1, held: 1 } });
    }
    expect(await lotteryCount()).toBe(before);
    // 自動本登録の環境変数OFF
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
    process.env.MUSE_AUTO_REGISTER_DISABLED = "1";
    try {
      expect(await send([full("sw-envauto")])).toMatchObject({ accepted: 1, registration: { registered: 0, held: 1 } });
    } finally {
      delete process.env.MUSE_AUTO_REGISTER_DISABLED;
    }
    expect(await lotteryCount()).toBe(before);
    // 戻して同じ案件を再送 → 本登録は1件だけ
    expect(await send([full("sw-envauto")])).toMatchObject({ unchanged: 1, registration: { registered: 1 } });
    expect(await lotteryCount()).toBe(before + 1);
  });

  it("③ 取り消し後の再送で再登録されない／保留解消 approve_with_edits は1件だけ登録・再承認で二重登録なし", async () => {
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
    await send([full("cx", {}, { deadline: obs("2099-07-20 23:59") })]);
    const c = await candOf("cx");
    const p = await propOf(c.id);
    const n0 = await lotteryCount();
    expect(await cancelMuseRegistration(admin, hid, c.id, p.proposal_key, { reason: "合成の誤登録" })).toMatchObject({ ok: true });
    expect(await send([full("cx", {}, { deadline: obs("2099-07-20 23:59") })])).toMatchObject({ registration: { registered: 0, skipped: 1 } });
    expect(await lotteryCount()).toBe(n0);

    // 保留解消: 自動本登録OFFで保留 → 人が修正して承認
    await setSwitch({ auto_register_enabled: false, stage: "proposals_only" });
    await send([full("hold1")]);
    const hc = await candOf("hold1");
    const hp = await propOf(hc.id);
    const n1 = await lotteryCount();
    const resolve = (edits: Record<string, string>) => resolveMuseProposal({ userDb: u.db, serviceDb: admin, householdId: hid, actorProfileId: adminProfile, proposalId: hp.id, decision: "approve_with_edits", edits });
    expect(await resolve({ conditions: "人の修正した条件" })).toMatchObject({ ok: true, outcome: "registered" });
    expect(await lotteryCount()).toBe(n1 + 1);
    expect(await resolve({})).toMatchObject({ ok: true, outcome: "already_registered" });
    expect(await lotteryCount()).toBe(n1 + 1);
    // 承認後に同じ案件が再送されても二重登録なし（スイッチをONに戻しても）
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
    expect(await send([full("hold1")])).toMatchObject({ registration: { registered: 0, skipped: 1 } });
    expect(await lotteryCount()).toBe(n1 + 1);
  });

  it("④ Egress実測: 1バッチあたりの呼び出し・読み書き行数・応答サイズ（点検索以外の読み取りを表ごとに明示）", async () => {
    await setSwitch({ auto_register_enabled: true, stage: "auto_register" });
    const run = async (label: string, proposals: unknown[]) => {
      const stats: Record<string, Stat> = {};
      const r = await post(batch(proposals), counted(admin, stats));
      const text = await r.text();
      expect(r.status).toBe(200);
      const sum = (pred: (k: string) => boolean) => Object.entries(stats).filter(([k]) => pred(k)).reduce((a, [, s]) => ({ calls: a.calls + s.calls, rows: a.rows + s.rows }), { calls: 0, rows: 0 });
      const reads = sum((k) => k.startsWith("select:"));
      const writes = sum((k) => !k.startsWith("select:"));
      const table = Object.entries(stats).map(([k, s]) => `${k}=${s.calls}回/${s.rows}行${s.head ? "(件数のみ)" : ""}`).join(", ");
      process.stderr.write(`[I6 egress] ${label}: 読取 ${reads.calls}回/${reads.rows}行・書込 ${writes.calls}回/${writes.rows}行・応答 ${Buffer.byteLength(text, "utf8")}B\n  内訳: ${table}\n`);
      return { stats, reads, writes, bytes: Buffer.byteLength(text, "utf8") };
    };
    const five = await run("5件（本登録2・保留1・仮登録1・exclude1）", [full("eg1"), full("eg2"), noDeadline("eg3"), full("eg4", { decision: "tentative" }), full("eg5", { decision: "exclude" })]);
    const resend = await run("5件・全件再送（別キー・unchanged）", [full("eg1"), full("eg2"), noDeadline("eg3"), full("eg4", { decision: "tentative" }), full("eg5", { decision: "exclude" })]);
    // 応答は件数内訳のみで小さい（提案本文・URLを含まない）
    expect(five.bytes).toBeLessThan(2000);
    expect(resend.bytes).toBeLessThan(2000);
    // 抽選・候補・提案の読み取りは、行数が項目数に比例する範囲（一覧走査で全件を読んでいない）: 項目あたりの返却行数は小さな定数
    for (const r of [five, resend]) {
      for (const tbl of ["lotteries", "collection_candidates", "registration_proposals"]) {
        const s = r.stats[`select:${tbl}`];
        if (s) expect(s.rows, tbl).toBeLessThanOrEqual(5 * 3);
      }
    }
  });
});
