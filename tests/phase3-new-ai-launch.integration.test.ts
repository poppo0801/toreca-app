/**
 * Phase 3 NEW_AI_LAUNCH: 新方式の自動の確定と、旧方式の停止の統合テスト（ローカルのSupabase・AIは呼ばない・架空データのみ）。
 *   npm run test:db
 * 確認すること: ①判断の主体が旧方式・自動登録 OFF・古い版では何もしない ②独立（検証済み）→新規に登録（既存の登録の経路・人の確認の記録は作らない）
 * ③既存と同じ（検証済み）→結び付け（情報源URLだけ・確定値は不変） ④除外（検証済み）→候補を除外（既存の抽選は変えない）
 * ⑤複数の機会: 確定できない機会があれば候補は残る・再実行で二重に登録しない ⑥同時に2回でも1件だけ ⑦照合の後に似た抽選が登録されたら登録しない
 * ⑧新方式が主体のとき、旧方式の再評価・候補の統合は何もしない
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/server/lottery-service";
import { PROPOSAL_PROMPT_VERSION } from "@/lib/judgment/xsource/proposal";
import { autoApplyCandidate } from "@/lib/server/proposals/auto-apply";
import { autoApplyDepsFor } from "@/lib/server/proposals/auto-apply-hooks";
import { runReevaluation, type ReevalReport } from "@/lib/server/collector/reevaluate";
import { runMergePass } from "@/lib/server/collector/merge-pass";
import { getExtractor } from "@/lib/ai/provider";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

const URL_BASE = "https://new-ai-launch.example.invalid";

describe.skipIf(!dbTestsEnabled)("Phase 3 NEW_AI_LAUNCH: 新方式の自動の確定", () => {
  const admin = adminClient();
  const svc = admin as unknown as Db;
  const userIds: string[] = [];
  let u1: Db;
  let hid: string;
  let chain: string;
  let store: string;
  let prod: string;
  let n = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const L = (d: unknown) => d as { from: (t: string) => any };
  const deps = () => autoApplyDepsFor(svc, hid, {});
  const setEngine = async (engine: "legacy" | "case", auto: boolean) => {
    await L(admin).from("collection_settings").update({ judgment_engine: engine, auto_register: auto }).eq("household_id", hid);
  };
  const mkLottery = async (deadlineAt: string, createdAt?: string) => {
    const id = (await L(u1).from("lotteries").insert({ household_id: hid, chain_id: chain, store_id: store, apply_deadline_precision: "date_time", apply_deadline_at: deadlineAt, receive_method: "store", apply_method: "web", event_state: "open", limit_basis: "account", limit_max_count: 1 }).select("id").single()).data!.id as string;
    await u1.from("lottery_items").insert({ household_id: hid, lottery_id: id, product_id: prod, quantity: 1, unit: "box" } as never);
    if (createdAt) await admin.from("lotteries").update({ created_at: createdAt }).eq("id", id);
    return id;
  };
  const mkCand = async () => {
    n++;
    const url = `${URL_BASE}/${n}`;
    const id = (await u1.from("collection_candidates").insert({ household_id: hid, dedupe_key: url, source_url: url, x_post_id: null, title: "t", status: "pending", job_state: "review", reasons: [], last_good: {} as never, draft: {} as never }).select("id").single()).data!.id as string;
    return { id, url };
  };
  const mkProposal = async (cand: { id: string; url: string }, o: { item?: number; decision?: string; verified?: boolean; identity?: Record<string, unknown> | null; deadline?: string; version?: string; exclude?: string }) => {
    n++;
    const fields: Record<string, unknown> = { store: { value: "架空ホビー駅前店", basis: "observed" }, product: { value: "拡張パック 架空の名前", basis: "observed" }, deadline: { value: o.deadline ?? "2026-12-20 23:59", basis: "observed" }, ...(o.exclude ? { exclude_reason: { value: o.exclude, basis: "observed" } } : {}), ...(o.identity ? { _identity: { value: "x", basis: "inferred", identity: o.identity } } : {}) };
    return (await admin.from("registration_proposals").insert({ household_id: hid, candidate_id: cand.id, proposal_key: n.toString(16).padStart(24, "0"), version: 1, input_hash: "abcdefabcdefabcd", item_no: o.item ?? 1, url_status: "url_from_item", decision: o.decision ?? "register", verified: o.verified ?? true, fields: fields as never, mode: "real", source_urls: [cand.url], prompt_version: o.version ?? PROPOSAL_PROMPT_VERSION } as never).select("id").single()).data!.id as string;
  };
  const indep = { relation: "independent", targetId: null, action: "create_new", verified: true, candidates: [] };
  const candRow = async (id: string) => (await admin.from("collection_candidates").select("status,job_state,lottery_id,draft,reasons").eq("id", id).single()).data!;
  const lotsWith = async (url: string) => ((await admin.from("lotteries").select("id,source_kind,registration_path").eq("household_id", hid).contains("source_urls", [url])).data ?? []);

  beforeAll(async () => {
    const a = await signInTestUser(admin, "p3nl", 1);
    userIds.push(a.userId);
    u1 = a.db;
    hid = (await u1.rpc("bootstrap_household")).data as string;
    chain = (await u1.from("chains").insert({ household_id: hid, name: "架空ホビー" }).select("id").single()).data!.id as string;
    store = (await u1.from("stores").insert({ household_id: hid, chain_id: chain, name: "駅前店" }).select("id").single()).data!.id as string;
    prod = (await u1.from("products").insert({ household_id: hid, official_name: "拡張パック 架空の名前", packs_per_box: 30 }).select("id").single()).data!.id as string;
    await u1.from("collection_settings").insert({ household_id: hid, auto_register: false, worker_enabled: false } as never);
  });
  afterAll(async () => {
    await admin.from("collection_candidates").delete().like("dedupe_key", `${URL_BASE}/%`);
    await cleanupTestUsers(admin, userIds);
  });

  it("① 判断の主体が旧方式・自動登録 OFF・古い版の登録案では何もしない", async () => {
    const c = await mkCand();
    await mkProposal(c, { identity: indep });
    await setEngine("legacy", true);
    expect(await autoApplyCandidate(deps(), c.id)).toEqual({ ran: false, reason: "engine_legacy" });
    await setEngine("case", false);
    expect(await autoApplyCandidate(deps(), c.id)).toEqual({ ran: false, reason: "auto_register_off" });
    await setEngine("case", true);
    expect(await autoApplyCandidate({ ...deps(), env: { NEW_AI_AUTO: "off" } }, c.id)).toEqual({ ran: false, reason: "env_off" });
    const old = await mkCand();
    await mkProposal(old, { identity: indep, version: "10z-1" });
    expect(await autoApplyCandidate(deps(), old.id)).toEqual({ ran: false, reason: "old_version" });
    expect(await lotsWith(old.url)).toHaveLength(0);
  });

  it("② 独立（検証済み）→ 新規に登録。人の確定の記録は作らない。再実行しても二重にしない", async () => {
    await setEngine("case", true);
    const c = await mkCand();
    const pid = await mkProposal(c, { identity: indep, deadline: "2026-12-21 23:59" });
    const r = await autoApplyCandidate(deps(), c.id);
    expect(r).toMatchObject({ ran: true, finalized: "auto_registered" });
    const lots = await lotsWith(c.url);
    expect(lots).toHaveLength(1);
    expect(lots[0]).toMatchObject({ source_kind: "auto", registration_path: "auto" });
    expect(await candRow(c.id)).toMatchObject({ status: "auto_registered", lottery_id: lots[0].id });
    expect((await admin.from("registration_proposal_reviews").select("id").eq("proposal_id", pid)).data ?? []).toHaveLength(0);
    expect(await autoApplyCandidate(deps(), c.id)).toMatchObject({ ran: false, reason: "not_pending" });
    expect(await lotsWith(c.url)).toHaveLength(1);
  });

  it("③ 既存と同じ（検証済み）→ 結び付け。抽選は情報源URLが足されるだけ", async () => {
    const lot = await mkLottery("2026-12-22T14:59:00Z", "2026-11-20T00:00:00Z");
    const before = (await admin.from("lotteries").select("chain_id,store_id,apply_deadline_at,event_state").eq("id", lot).single()).data;
    const c = await mkCand();
    await mkProposal(c, { identity: { relation: "same", targetId: lot, action: "link_existing", verified: true, candidates: [{ id: lot }] }, deadline: "2026-12-22 23:59" });
    expect(await autoApplyCandidate(deps(), c.id)).toMatchObject({ ran: true, linked: [lot], created: [], finalized: "duplicate" });
    const after = (await admin.from("lotteries").select("chain_id,store_id,apply_deadline_at,event_state,source_urls").eq("id", lot).single()).data!;
    expect(after.source_urls).toContain(c.url);
    expect({ chain_id: after.chain_id, store_id: after.store_id, apply_deadline_at: after.apply_deadline_at, event_state: after.event_state }).toEqual(before);
    expect(await candRow(c.id)).toMatchObject({ status: "duplicate", lottery_id: lot });
  });

  it("④ 除外（検証済み）→ 候補を除外。既存の抽選は変えない／未検証の除外は候補に残す", async () => {
    const c = await mkCand();
    await mkProposal(c, { decision: "exclude", exclude: "抽選の結果の告知（応募の受付ではない）" });
    expect(await autoApplyCandidate(deps(), c.id)).toMatchObject({ ran: true, excluded: 1, finalized: "excluded" });
    const row = await candRow(c.id);
    expect(row.status).toBe("excluded");
    expect(row.reasons.join()).toContain("抽選の結果の告知");
    const c2 = await mkCand();
    await mkProposal(c2, { decision: "exclude", verified: false });
    expect(await autoApplyCandidate(deps(), c2.id)).toMatchObject({ ran: true, finalized: null });
    expect((await candRow(c2.id)).status).toBe("pending");
  });

  it("⑤ 複数の機会: 確定できない機会（未照合・暫定・既存の更新）があれば候補は残る。他の機会は登録され、隠れない", async () => {
    const c = await mkCand();
    await mkProposal(c, { item: 1, identity: indep, deadline: "2026-12-23 23:59" });
    await mkProposal(c, { item: 2, identity: { relation: "unknown", targetId: null, action: "ask_human", verified: false, pending: "no_time", candidates: [] }, deadline: "2026-12-24 23:59" });
    await mkProposal(c, { item: 3, decision: "tentative", identity: indep, deadline: "2026-12-25 23:59" });
    const r = await autoApplyCandidate(deps(), c.id);
    expect(r).toMatchObject({ ran: true, finalized: null });
    if (r.ran) {
      expect(r.created).toHaveLength(1);
      expect(r.held.map((h) => h.why).join()).toMatch(/照合が未了.*暫定/);
    }
    const row = await candRow(c.id);
    expect(row).toMatchObject({ status: "pending", job_state: "review" });
    expect(Object.keys((row.draft as { autoApply: object }).autoApply)).toHaveLength(1);
    // 同じ登録案のままの再実行は何もしない（二重に登録しない）
    expect(await autoApplyCandidate(deps(), c.id)).toEqual({ ran: false, reason: "unchanged" });
    expect(await lotsWith(c.url)).toHaveLength(1);
  });

  it("⑥ 同時に2回動いても、登録は1件だけ", async () => {
    const c = await mkCand();
    await mkProposal(c, { identity: indep, deadline: "2026-12-26 23:59" });
    await Promise.all([autoApplyCandidate(deps(), c.id), autoApplyCandidate(deps(), c.id)]);
    expect(await lotsWith(c.url)).toHaveLength(1);
  });

  it("⑦ 照合の後に、同じ抽選の可能性が高いものが登録されたら、自動では登録しない", async () => {
    const c = await mkCand();
    await mkProposal(c, { identity: indep, deadline: "2026-12-27 23:59" });
    await mkLottery("2026-12-27T14:59:00Z", new Date(Date.now() + 60_000).toISOString());
    const r = await autoApplyCandidate(deps(), c.id);
    expect(r).toMatchObject({ ran: true, created: [], finalized: null });
    if (r.ran) expect(r.held[0].why).toContain("照合の後に似た抽選");
    expect(await lotsWith(c.url)).toHaveLength(0);
  });

  it("⑧ 新方式が主体のとき、旧方式の再評価・候補の統合は何もしない", async () => {
    await setEngine("case", true);
    const base = { db: u1, householdId: hid, trigger: "manual" as const, now: new Date(), actor: null, canRegister: true, extractor: getExtractor({ AI_PROVIDER: "mock" }), xClient: null };
    const re = (await runReevaluation(base, { execute: true, aiMax: 0 })) as ReevalReport | { ok: false; message: string };
    expect(re.ok).toBe(false);
    const mp = await runMergePass(base, { execute: true });
    expect(mp.plans).toHaveLength(0);
    await setEngine("legacy", false);
  });
});
