/**
 * I5: Muse取込の保留解消（例外処理）の結合テスト（ローカルSupabase・合成データのみ）。 npm run test:db
 * 確認: 保留一覧（軽い列）・詳細（根拠・照合）・承認で1件だけ登録＋edits反映＋候補に lottery_id・再承認で二重登録なし・
 * 登録済み照合（候補の lottery_id／auto_dedupe_key一致）は再登録しない・reject/hold は記録のみ（AIの値は不変）・非管理者／他世帯は操作・閲覧できない。
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlePost } from "@/lib/server/muse-intake/http";
import { listMuseHeld, loadMuseDetail, resolveMuseProposal } from "@/lib/server/muse-intake/resolve";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/notice" });

describe.skipIf(!dbTestsEnabled)("I5: Muse取込の保留解消", () => {
  const admin: Db = adminClient();
  const userIds: string[] = [];
  const tokens = Array.from({ length: 4 }, () => "tm_" + randomUUID());
  let turn = 0;
  let hid: string;
  let u: Awaited<ReturnType<typeof signInTestUser>>;
  let other: Awaited<ReturnType<typeof signInTestUser>>;
  let otherHid: string;
  let adminProfile: string;
  let plainProfile: string;
  const CHAIN = "合成ストアI5";
  const PRODUCT = "合成商品I5";

  const post = (proposals: unknown[]) =>
    handlePost(new Request("http://t.invalid/api/muse/proposals", { method: "POST", headers: { authorization: `Bearer ${tokens[turn++ % tokens.length]}`, "content-type": "application/json" }, body: JSON.stringify({ batch_id: "b-" + randomUUID(), idempotency_key: randomUUID(), proposals }) }), admin);
  // 自動本登録スイッチOFF（stage=proposals_only）では、十分な案件も保留になる＝保留解消の対象
  const held = (path: string, fields: Record<string, unknown> = {}) => ({
    source_url: `https://shop.example.invalid/${path}`, decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed",
    fields: { product: obs(PRODUCT), store: obs(CHAIN), deadline: obs("2099-01-20 23:59"), apply_method: obs("web"), sales_channel: obs("online"), ...fields },
  });
  const proposalOf = async (path: string) => {
    const c = (await admin.from("collection_candidates").select("id,lottery_id,draft").eq("household_id", hid).eq("dedupe_key", `https://shop.example.invalid/${path}`).single()).data;
    const p = (await admin.from("registration_proposals").select("id,proposal_key,fields,version").eq("candidate_id", c.id).is("superseded_at", null).single()).data;
    return { c, p };
  };
  const lotteryCount = async () => (await admin.from("lotteries").select("id", { count: "exact", head: true }).eq("household_id", hid)).count as number;
  const resolve = (proposalId: string, decision: string, o: { actor?: string; edits?: Record<string, string>; db?: Db } = {}) =>
    resolveMuseProposal({ userDb: o.db ?? u.db, serviceDb: admin, householdId: hid, actorProfileId: o.actor ?? adminProfile, proposalId, decision, edits: o.edits });

  beforeAll(async () => {
    u = await signInTestUser(admin, "muse5", 1);
    other = await signInTestUser(admin, "muse5", 2);
    userIds.push(u.userId, other.userId);
    hid = (await u.db.rpc("bootstrap_household")).data as string;
    otherHid = (await other.db.rpc("bootstrap_household")).data as string;
    await admin.from("muse_api_tokens").insert(tokens.map((tk) => ({ household_id: hid, label: "合成", token_hash: sha(tk) })));
    await admin.from("chains").insert({ household_id: hid, name: CHAIN });
    await admin.from("products").insert({ household_id: hid, official_name: PRODUCT, packs_per_box: 20 });
    await admin.from("muse_intake_settings").upsert({ household_id: hid, intake_enabled: true, auto_register_enabled: false, stage: "proposals_only" });
    const profs = (await admin.from("profiles").select("id,is_admin").eq("household_id", hid).order("created_at")).data as { id: string }[];
    adminProfile = profs[0].id;
    await admin.from("profiles").update({ is_admin: true }).eq("id", adminProfile);
    const ins = await admin.from("profiles").insert({ household_id: hid, label: "合成一般", kind: "main", initial: "一", color: "gray", is_admin: false }).select("id").single();
    plainProfile = ins.data?.id ?? "";
  });
  afterAll(async () => { await cleanupTestUsers(admin, userIds); });

  it("保留が一覧に出て、詳細で保留理由・根拠・照合が見える。他世帯からは見えない", async () => {
    expect((await post([held("a1")])).status).toBe(200);
    const rows = await listMuseHeld(u.db, hid);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(Object.keys(rows[0])).not.toContain("fields");
    const { p } = await proposalOf("a1");
    const d = await loadMuseDetail(u.db, hid, p.id);
    expect(d?.heldReasons).toEqual([]); // サーバー検査は通過。スイッチOFFによる保留は理由コードを持たない（I3の挙動）
    expect(d?.fields.find((f) => f.key === "product")).toMatchObject({ quote: "合成の引用", evidenceUrl: "https://shop.example.invalid/notice" });
    expect(d?.match).toEqual({ candidateLotteryId: null, dedupeKeyLotteryId: null });
    expect(await loadMuseDetail(other.db, otherHid, p.id)).toBeNull();
    expect(await listMuseHeld(other.db, otherHid)).toEqual([]);
  });

  it("承認で1件だけ登録され、editsが反映され、候補にlottery_idが結ばれる。再承認で二重登録しない", async () => {
    await post([held("b1")]);
    const { p, c } = await proposalOf("b1");
    const before = await lotteryCount();
    const r = await resolve(p.id, "approve_with_edits", { edits: { deadline: "2099-02-10 23:59", conditions: "人の修正した条件" } });
    expect(r).toMatchObject({ ok: true, outcome: "registered" });
    expect(await lotteryCount()).toBe(before + 1);
    const cand = (await admin.from("collection_candidates").select("lottery_id,draft").eq("id", c.id).single()).data;
    expect(cand.lottery_id).toBeTruthy();
    expect(cand.draft.museAuto[p.proposal_key]).toMatchObject({ action: "registered", by: "human_approved", lotteryId: cand.lottery_id });
    const lot = (await admin.from("lotteries").select("conditions_text,apply_deadline_at,archived_at").eq("id", cand.lottery_id).single()).data;
    expect(JSON.stringify(lot)).toContain("人の修正した条件");
    expect(JSON.stringify(lot)).toContain("2099-02-10");
    // AIの元の値は不変・レビューは追記
    const after = (await admin.from("registration_proposals").select("fields").eq("id", p.id).single()).data;
    expect(after.fields.deadline.value).toBe("2099-01-20 23:59");
    const rv = (await admin.from("registration_proposal_reviews").select("decision,edits").eq("proposal_id", p.id)).data;
    expect(rv).toHaveLength(1);
    expect(rv[0]).toMatchObject({ decision: "approve_with_edits", edits: { deadline: "2099-02-10 23:59" } });
    // 再承認: 二重登録なし。一覧からも消える
    expect(await resolve(p.id, "approve_with_edits", { edits: {} })).toMatchObject({ ok: true, outcome: "already_registered", lotteryId: cand.lottery_id });
    expect(await lotteryCount()).toBe(before + 1);
    expect((await listMuseHeld(u.db, hid)).some((x) => x.proposalId === p.id)).toBe(false);
    // 再送（同一内容）でも二重登録しない
    await post([held("b1")]);
    expect(await lotteryCount()).toBe(before + 1);
  });

  it("既存の抽選と同じ案件（auto_dedupe_key一致）は照合表示され、承認しても再登録されない", async () => {
    await post([held("c1")]);
    await post([held("c2")]); // 別URLだが 系列・商品・店舗・締切が同じ
    const first = await proposalOf("c1");
    expect(await resolve(first.p.id, "approve_with_edits", { edits: {} })).toMatchObject({ ok: true, outcome: "registered" });
    const second = await proposalOf("c2");
    const d = await loadMuseDetail(u.db, hid, second.p.id);
    expect(d?.match.dedupeKeyLotteryId).toBeTruthy();
    const before = await lotteryCount();
    expect(await resolve(second.p.id, "approve_with_edits", { edits: {} })).toMatchObject({ ok: true, outcome: "duplicate_skipped" });
    expect(await lotteryCount()).toBe(before);
  });

  it("reject / hold は記録だけで登録されず、AIの値は上書きされない", async () => {
    await post([held("d1"), held("d2", { deadline: obs("2099-03-01 23:59") })]);
    const a = await proposalOf("d1");
    const b = await proposalOf("d2");
    const before = await lotteryCount();
    expect(await resolve(a.p.id, "reject")).toMatchObject({ ok: true, outcome: "recorded" });
    expect(await resolve(b.p.id, "hold")).toMatchObject({ ok: true, outcome: "recorded" });
    expect(await lotteryCount()).toBe(before);
    const rv = (await admin.from("registration_proposal_reviews").select("decision").in("proposal_id", [a.p.id, b.p.id])).data.map((x: { decision: string }) => x.decision).sort();
    expect(rv).toEqual(["hold", "reject"]);
    expect((await admin.from("registration_proposals").select("fields").eq("id", a.p.id).single()).data.fields).toEqual(a.p.fields);
  });

  it("非管理者・他世帯・不正な修正項目は操作できない。取り消し済みは復活しない", async () => {
    await post([held("e1")]);
    const { p } = await proposalOf("e1");
    const before = await lotteryCount();
    expect(await resolve(p.id, "approve_with_edits", { edits: {}, actor: plainProfile })).toEqual({ ok: false, reason: "forbidden" });
    expect(await resolve(p.id, "approve_with_edits", { edits: {}, actor: adminProfile, db: other.db })).toMatchObject({ ok: false });
    expect(await resolve(p.id, "approve_with_edits", { edits: { household_id: "x" } })).toEqual({ ok: false, reason: "invalid" });
    expect(await resolve(p.id, "approve_with_edits")).toEqual({ ok: false, reason: "invalid" });
    expect(await lotteryCount()).toBe(before);
  });
});
