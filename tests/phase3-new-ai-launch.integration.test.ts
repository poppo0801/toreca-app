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
import { finalizeProposal } from "@/lib/server/proposals/finalize-job";
import { shadowJobHash } from "@/lib/collector/shadow-hash";
import { repairQueue } from "@/lib/server/shadow/worker";
import { EVIDENCE_VERSION } from "@/lib/collector/evidence";
import type { FinalizeAi, FinalizeInput } from "@/lib/judgment/xsource/finalize";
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
  /** 最終判断の代わり（AIは呼ばない）。渡された入力の最初の系列・店舗・商品で登録する。over で差し替える */
  let calls = 0;
  let over: ((i: FinalizeInput) => Record<string, unknown>) | null = null;
  const ai = Object.assign(
    async (i: FinalizeInput) => {
      calls++;
      return { raw: { action: "create", reason: "登録できる", missing: "", quote: "", targetId: null, groupWith: null, chain: { masterId: i.chains[0]?.id ?? null, name: i.chains[0]?.name ?? "", isNew: false, why: "" }, channel: "store", storeMode: "fixed", stores: [{ masterId: i.stores[0]?.id ?? null, name: i.stores[0]?.name ?? "", prefecture: "" }], products: [{ masterId: i.products[0]?.id ?? null, name: i.products[0]?.name ?? "", isNew: false, quantity: 1, unit: "box" }], multiMode: "single", changes: [], ...(over ? over(i) : {}) }, costJpy: 0.1 };
    },
    { worstCostJpy: () => 0.5, model: "test" },
  ) as FinalizeAi;
  const deps = () => ({ ...autoApplyDepsFor(svc, hid, {}), finalize: (a: Parameters<NonNullable<ReturnType<typeof autoApplyDepsFor>["finalize"]>>[0]) => finalizeProposal({ ...a, ai, remainingJpy: 10 }) });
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
    const id = (await u1.from("collection_candidates").insert({ household_id: hid, dedupe_key: url, source_url: url, x_post_id: null, title: "t", status: "pending", job_state: "review", reasons: [], last_good: { evidence: { v: EVIDENCE_VERSION, text: "架空ホビー駅前店 拡張パック 架空の名前 抽選受付 締切は12月30日まで延長 新店舗A 新店舗B あたらしいカードの店 応募はフォームから", textChars: 60, hash: "0123456789abcdef01234567", truncated: false, fetchedAt: "2026-12-01T00:00:00.000Z", url, via: "web_fetch", links: [], imageCount: 0 } } as never, draft: {} as never }).select("id").single()).data!.id as string;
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

  it("④ 除外（検証済み）→ 候補を除外。既存の抽選は変えない／未検証の除外は最終判断に任せる", async () => {
    const c = await mkCand();
    await mkProposal(c, { decision: "exclude", exclude: "抽選の結果の告知（応募の受付ではない）" });
    expect(await autoApplyCandidate(deps(), c.id)).toMatchObject({ ran: true, excluded: 1, finalized: "excluded" });
    const row = await candRow(c.id);
    expect(row.status).toBe("excluded");
    expect(row.reasons.join()).toContain("抽選の結果の告知");
    const c2 = await mkCand();
    await mkProposal(c2, { decision: "exclude", verified: false });
    over = () => ({ action: "hold", missing: "確認が必要" });
    expect(await autoApplyCandidate(deps(), c2.id)).toMatchObject({ ran: true, finalized: null });
    expect((await candRow(c2.id)).status).toBe("pending");
    over = null;
  });

  it("⑤ 複数の機会: 決められない機会（hold）があれば候補は残る。暫定・照合の不明でも、AIが決められれば登録する。費用は1回だけ", async () => {
    const c = await mkCand();
    await mkProposal(c, { item: 1, identity: indep, deadline: "2026-12-23 23:59" });
    await mkProposal(c, { item: 2, decision: "tentative", verified: false, identity: { relation: "unknown", targetId: null, action: "ask_human", verified: false, pending: "no_time", candidates: [] }, deadline: "2027-02-24 23:59" });
    await mkProposal(c, { item: 3, identity: indep, deadline: "2027-04-25 23:59" });
    over = (i) => (String(i.fields.deadline?.value).startsWith("2027-04") ? { action: "hold", missing: "商品名が公開されていない" } : {});
    const before = calls;
    const r = await autoApplyCandidate(deps(), c.id);
    expect(r).toMatchObject({ ran: true, finalized: null });
    if (r.ran) {
      expect(r.created).toHaveLength(2);
      expect(r.held).toEqual([{ item: 3, why: "商品名が公開されていない" }]);
    }
    expect(calls - before).toBe(3);
    const row = await candRow(c.id);
    expect(row).toMatchObject({ status: "pending", job_state: "review", reasons: ["商品名が公開されていない"] });
    expect(Object.keys((row.draft as { autoApply: object }).autoApply)).toHaveLength(2);
    // 見直しでは、保存した判断を使い、AIを呼ばない・二重に登録しない
    await autoApplyCandidate(deps(), c.id);
    expect(calls - before).toBe(3);
    expect(await lotsWith(c.url)).toHaveLength(2);
    expect((await admin.from("shadow_judgments").select("id").eq("candidate_id", c.id).eq("structure_new", "finalize")).data ?? []).toHaveLength(3); // 費用の記録
    over = null;
  });

  it("⑥ 同時に2回動いても、登録は1件だけ", async () => {
    const c = await mkCand();
    await mkProposal(c, { identity: indep, deadline: "2026-12-26 23:59" });
    await Promise.all([autoApplyCandidate(deps(), c.id), autoApplyCandidate(deps(), c.id)]);
    expect(await lotsWith(c.url)).toHaveLength(1);
  });

  it("⑦ 調査の後に似た抽選が登録されたら、AIが照らし直して結び付ける（候補に残し続けない）", async () => {
    const c = await mkCand();
    await mkProposal(c, { identity: indep, deadline: "2026-12-27 23:59" });
    const lot = await mkLottery("2026-12-27T14:59:00Z", new Date(Date.now() - 1000).toISOString());
    over = (i) => { const t = i.targets.find((x) => x.applyDeadline?.startsWith("2026-12-27")); return t ? { action: "link", targetId: t.id, reason: "同じ抽選" } : {}; };
    const r = await autoApplyCandidate(deps(), c.id);
    expect(r).toMatchObject({ ran: true, created: [], linked: [lot], finalized: "duplicate" });
    over = null;
  });

  it("⑦-2 照合先が、除外された（登録されていない）候補なら、新規に登録する。利用者が対象外にした候補は、状態つきでAIに渡す", async () => {
    const dead = await mkCand();
    await mkProposal(dead, { identity: indep, deadline: "2027-05-05 23:59" });
    const deadKey = n.toString(16).padStart(24, "0");
    await admin.from("collection_candidates").update({ status: "excluded", reasons: ["一括整理"] }).eq("id", dead.id);
    const byUser = await mkCand();
    await mkProposal(byUser, { identity: indep, deadline: "2027-05-05 23:59" });
    await admin.from("collection_candidates").update({ status: "excluded", reasons: ["利用者が除外しました"] }).eq("id", byUser.id);
    const c = await mkCand();
    await mkProposal(c, { identity: { relation: "update", targetId: `p:${deadKey}`, action: "update_existing", verified: true, candidates: [{ id: `p:${deadKey}` }] }, deadline: "2027-05-05 23:59" });
    let states: string[] = [];
    over = (i) => { states = i.targets.filter((t) => t.kind === "proposal").map((t) => t.state); return {}; };
    expect(await autoApplyCandidate(deps(), c.id)).toMatchObject({ ran: true, held: [], finalized: "auto_registered" });
    expect(states).toContain("excluded_by_user");
    expect(states).not.toContain("registered");
    expect(states.filter((x) => x === "excluded_by_user")).toHaveLength(1); // 一括整理で除外した候補は渡さない
    over = null;
  });

  it("⑦-3 更新: 自動で登録した抽選は締切を延ばし、前後の値を残す。利用者が入力した値は変えず、候補に残して知らせる", async () => {
    for (const human of [false, true]) {
      const day = human ? "29" : "28";
      const lot = await mkLottery(`2026-12-${day}T14:59:00Z`, "2026-11-20T00:00:00Z");
      await L(admin).from("lotteries").update({ source_kind: human ? "manual" : "auto" }).eq("id", lot);
      const c = await mkCand();
      await mkProposal(c, { identity: { relation: "update", targetId: lot, action: "update_existing", verified: true, candidates: [{ id: lot }] }, deadline: "2026-12-30 23:59" });
      over = (i) => ({ action: "update", targetId: i.targets.find((t) => t.applyDeadline?.startsWith(`2026-12-${day}`))?.id ?? null, changes: [{ field: "deadline", value: "2026-12-30 23:59", quote: "締切は12月30日まで延長" }, { field: "result_at", value: "2027-01-10", quote: "抽選受付" }] });
      const r = await autoApplyCandidate(deps(), c.id);
      const row = (await L(admin).from("lotteries").select("apply_deadline_at,result_date,update_history").eq("id", lot).single()).data;
      expect(row.result_date).toBe("2027-01-10"); // 空欄は埋める
      expect(row.update_history).toHaveLength(1);
      if (human) {
        expect(new Date(row.apply_deadline_at).toISOString()).toBe("2026-12-29T14:59:00.000Z");
        expect(r).toMatchObject({ ran: true, finalized: null });
        if (r.ran) expect(r.held[0].why).toContain("利用者が入力した値");
      } else {
        expect(new Date(row.apply_deadline_at).toISOString()).toBe("2026-12-30T14:59:00.000Z");
        expect(row.update_history[0].before.apply_deadline_at).toBeTruthy();
        expect(r).toMatchObject({ ran: true, updated: [lot], finalized: "duplicate" });
      }
    }
    over = null;
  });

  it("⑦-4 通販だけ（店舗なし）・店舗ごとに独立（まとめる）・応募時に店舗を選ぶ・新しい系列と商品を登録できる", async () => {
    const run = async (o: Record<string, unknown>) => {
      const c = await mkCand();
      await mkProposal(c, { identity: indep, deadline: `2027-0${(n % 5) + 5}-15 23:59` });
      over = () => o;
      const r = await autoApplyCandidate(deps(), c.id);
      over = null;
      expect(r).toMatchObject({ ran: true, finalized: "auto_registered" });
      const ids = r.ran ? r.created : [];
      return (await L(admin).from("lotteries").select("id,chain_id,store_id,store_mode,receive_method,bulk_group_id,selectable_stores").in("id", ids)).data as { chain_id: string; store_id: string | null; store_mode: string; receive_method: string; bulk_group_id: string | null; selectable_stores: unknown }[];
    };
    const online = await run({ channel: "online", storeMode: "none", stores: [] });
    expect(online[0]).toMatchObject({ store_id: null, store_mode: "none", receive_method: "shipping" });
    const per = await run({ storeMode: "per_store", stores: [{ masterId: null, name: "新店舗A", prefecture: "大阪府" }, { masterId: null, name: "新店舗B", prefecture: "大阪府" }] });
    expect(per).toHaveLength(2);
    expect(per[0].bulk_group_id).toBeTruthy();
    expect(per[0].bulk_group_id).toBe(per[1].bulk_group_id);
    const sel = await run({ storeMode: "select_on_apply", stores: [{ masterId: null, name: "新店舗A", prefecture: "" }] });
    expect(sel[0]).toMatchObject({ store_mode: "select_on_apply" });
    expect(sel[0].selectable_stores).toHaveLength(1);
    const nw = await run({ channel: "online", storeMode: "none", stores: [], chain: { masterId: null, name: "あたらしいカードの店", isNew: true, why: "一覧に無い" } });
    expect(nw[0].chain_id).not.toBe(chain);
  });

  it("⑦-5 引用・IDの不整合は採用しない（1回やり直し、直らなければ候補に残す）", async () => {
    const c = await mkCand();
    await mkProposal(c, { identity: indep, deadline: "2027-07-01 23:59" });
    over = () => ({ chain: { masterId: null, name: "原文に無い系列", isNew: true, why: "" } });
    const before = calls;
    const r = await autoApplyCandidate(deps(), c.id);
    expect(r).toMatchObject({ ran: true, created: [], finalized: null });
    if (r.ran) expect(r.held[0].why).toContain("判断の根拠を確認できない");
    expect(calls - before).toBe(2);
    over = null;
  });

  it("⑦-6 待ち行列の修復: 判断せずに閉じたジョブだけを待ちに戻す（判断済み・確認待ちでない候補は戻さない）", async () => {
    await setEngine("case", true);
    await L(admin).from("shadow_settings").upsert({ household_id: hid, enabled: true, enqueue_enabled: true, daily_budget_jpy: 10, monthly_budget_jpy: 10, per_case_cap_jpy: 3, max_jobs_per_run: 3, retention_days: 30 });
    const mk = async (o: { via: string; status: string; skip: string | null; cand?: string }) => {
      const c = await mkCand();
      const ev = { v: EVIDENCE_VERSION, text: "架空のお店の抽選の告知です", textChars: 13, hash: n.toString(16).padStart(64, "0"), truncated: false, fetchedAt: "2026-12-01T00:00:00.000Z", url: c.url, via: o.via, links: [], imageCount: 0 };
      await admin.from("collection_candidates").update({ last_good: { evidence: ev }, status: o.cand ?? "pending" } as never).eq("id", c.id);
      const { error } = await L(admin).from("shadow_jobs").insert({ household_id: hid, candidate_id: c.id, evidence_hash: shadowJobHash(ev as never)!, status: o.status, skip_reason: o.skip });
      expect(error).toBeNull();
      return async () => ((await L(admin).from("shadow_jobs").select("status").eq("candidate_id", c.id)).data as { status: string }[]).map((x) => x.status);
    };
    const reset = await mk({ via: "web_fetch", status: "skipped", skip: "bulk_reset" });
    const card = await mk({ via: "list_card", status: "skipped", skip: "not_public" });
    const priv = await mk({ via: "web_fetch", status: "skipped", skip: "not_public" });
    const done = await mk({ via: "web_fetch", status: "done", skip: null });
    const gone = await mk({ via: "web_fetch", status: "skipped", skip: "bulk_reset", cand: "excluded" });
    await repairQueue(svc, new Date());
    expect([await reset(), await card(), await priv(), await done(), await gone()]).toEqual([["queued"], ["queued"], ["skipped"], ["done"], ["skipped"]]);
    await L(admin).from("shadow_jobs").delete().eq("household_id", hid);
    await L(admin).from("shadow_settings").delete().eq("household_id", hid);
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
