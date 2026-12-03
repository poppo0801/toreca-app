/**
 * Phase 3 PILOT_READINESS §3: 人が確定する登録案（半自動運用の準備）の統合テスト（ローカルのSupabase・利用者のログイン＝RLS・AIは呼ばない）。
 *   npm run test:db
 * 確認すること: ①未照合・古い版・登録済みの候補は確定できない ②AIが「既存と同じ」と判断していれば結び付けられ、抽選には情報源URLが足されるだけ（確定情報は不変）・二重に結び付けない・レビューの履歴に残る
 * ③照合の後に登録された似た抽選を見せ、確認なしでは結び付けない・表示していない抽選には結び付けない ④登録案から登録フォームの下書きを作れる ⑤既定OFF
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/server/lottery-service";
import { loadAppData } from "@/lib/server/lottery-service";
import { appendSourceUrl } from "@/lib/server/collector/run";
import { checkConfirmable, draftFromProposal, linkProposalToLottery, proposalConfirmEnabled, saveProposalLottery } from "@/lib/server/proposals/confirm";
import { saveLottery } from "@/lib/server/lottery-service";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

const URL_BASE = "https://pilot-confirm.example.invalid";

describe.skipIf(!dbTestsEnabled)("Phase 3 PILOT_READINESS: 人が確定する登録案", () => {
  const admin = adminClient();
  const userIds: string[] = [];
  let u1: Db;
  let hid: string;
  let chain: string;
  let store: string;
  let prod: string;
  let n = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const L = (d: unknown) => d as { from: (t: string) => any };
  const mkLottery = async (createdAt: string) => {
    const id = (await L(u1).from("lotteries").insert({ household_id: hid, chain_id: chain, store_id: store, apply_deadline_precision: "date_time", apply_deadline_at: "2026-11-30T14:59:00Z", receive_method: "store", apply_method: "web", event_state: "open", limit_basis: "account", limit_max_count: 1, source_kind: "auto", source_urls: ["https://pilot-confirm.example.invalid/orig"] }).select("id").single()).data.id as string;
    await u1.from("lottery_items").insert({ household_id: hid, lottery_id: id, product_id: prod, quantity: 1, unit: "box" } as never);
    await admin.from("lotteries").update({ created_at: createdAt }).eq("id", id);
    return id;
  };
  const mkProposal = async (identity: Record<string, unknown> | null, version = 1, reuse?: { cand: string; url: string; item: number }) => {
    n++;
    const url = reuse?.url ?? `${URL_BASE}/${n}`;
    const cand = reuse?.cand ?? ((await u1.from("collection_candidates").insert({ household_id: hid, dedupe_key: url, source_url: url, x_post_id: null, title: "t", status: "pending", job_state: "review", reasons: [], last_good: {} as never, draft: {} as never }).select("id").single()).data!.id as string);
    const fields: Record<string, unknown> = { store: { value: "架空ホビー駅前店", basis: "observed" }, product: { value: "拡張パック 架空の名前", basis: "observed" }, deadline: { value: "2026-11-30 23:59", basis: "observed" }, ...(identity ? { _identity: { value: "x", basis: "inferred", identity } } : {}) };
    const key = (n.toString(16).padStart(24, "0"));
    const row = (await admin.from("registration_proposals").insert({ household_id: hid, candidate_id: cand, proposal_key: key, version, input_hash: "abcdefabcdefabcd", item_no: reuse?.item ?? 1, url_status: "url_from_item", decision: "register", verified: true, fields: fields as never, mode: "real", source_urls: [url] } as never).select("id").single()).data!.id as string;
    return { cand, row, url };
  };
  beforeAll(async () => {
    const a = await signInTestUser(admin, "p3pc", 1);
    userIds.push(a.userId);
    u1 = a.db;
    hid = (await u1.rpc("bootstrap_household")).data as string;
    chain = (await u1.from("chains").insert({ household_id: hid, name: "架空ホビー" }).select("id").single()).data!.id as string;
    store = (await u1.from("stores").insert({ household_id: hid, chain_id: chain, name: "駅前店" }).select("id").single()).data!.id as string;
    prod = (await u1.from("products").insert({ household_id: hid, official_name: "拡張パック 架空の名前", packs_per_box: 30 }).select("id").single()).data!.id as string;
  });
  afterAll(async () => {
    await admin.from("collection_candidates").delete().like("dedupe_key", `${URL_BASE}/%`);
    await cleanupTestUsers(admin, userIds);
  });

  it("⑤ 既定OFF: PROPOSAL_CONFIRM=on と、ローカル開発または本番の利用者承認の両方が要る", () => {
    expect(proposalConfirmEnabled({})).toBe(false);
    expect(proposalConfirmEnabled({ PROPOSAL_CONFIRM: "on", VERCEL_ENV: "production" })).toBe(false);
    expect(proposalConfirmEnabled({ PROPOSAL_CONFIRM: "on", VERCEL_ENV: "production", PROPOSAL_CONFIRM_PROD_APPROVED: "yes" })).toBe(true);
    expect(proposalConfirmEnabled({ PROPOSAL_CONFIRM: "on", VERCEL_ENV: "production", PROPOSAL_CONFIRM_PROD_APPROVED: "yes", PROPOSAL_KILL: "on" })).toBe(false);
    expect(proposalConfirmEnabled({ PROPOSAL_CONFIRM: "on", TOREMANE_ENV: "local", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321" })).toBe(true);
  });

  it("① 未照合は確認を求める・古い版・登録済みの候補は確定できない", async () => {
    const p1 = await mkProposal({ relation: "unknown", targetId: null, action: "ask_human", verified: false, pending: "load_failed", candidates: [] });
    expect((await checkConfirmable(u1, hid, p1.row, 1)).check.needsAck.join()).toContain("照合がまだ終わっていません");
    const p2 = await mkProposal({ relation: "independent", targetId: null, action: "create_new", verified: true, candidates: [], at: new Date().toISOString() });
    expect((await checkConfirmable(u1, hid, p2.row, 2)).check.blockers.join()).toContain("新しい版");
    await admin.from("collection_candidates").update({ status: "auto_registered" }).eq("id", p2.cand);
    expect((await checkConfirmable(u1, hid, p2.row, 1)).check.blockers.join()).toContain("登録・結び付け済み");
  });

  it("② 既存と同じ（検証済み）→ 結び付け。抽選は情報源URLが足されるだけ・二重に結び付けない・レビューに残る", async () => {
    const lot = await mkLottery("2026-11-20T00:00:00Z");
    const p = await mkProposal({ relation: "same", targetId: lot, action: "link_existing", verified: true, candidates: [{ id: lot }], at: new Date().toISOString() });
    const c = await checkConfirmable(u1, hid, p.row, 1);
    expect(c.check.ok).toBe(true);
    expect(c.check.needsAck.join()).toContain("既存と同じ"); // 新規にするなら確認が要る
    const before = (await admin.from("lotteries").select("chain_id,store_id,apply_deadline_at,event_state").eq("id", lot).single()).data;
    const r = await linkProposalToLottery(u1, hid, { proposalId: p.row, version: 1, lotteryId: lot, appendSource: appendSourceUrl });
    expect(r).toEqual({ ok: true });
    const after = (await admin.from("lotteries").select("chain_id,store_id,apply_deadline_at,event_state,source_urls").eq("id", lot).single()).data!;
    expect(after.source_urls).toContain(p.url);
    expect({ chain_id: after.chain_id, store_id: after.store_id, apply_deadline_at: after.apply_deadline_at, event_state: after.event_state }).toEqual(before);
    expect((await admin.from("collection_candidates").select("status,lottery_id").eq("id", p.cand).single()).data).toMatchObject({ status: "duplicate", lottery_id: lot });
    const again = await linkProposalToLottery(u1, hid, { proposalId: p.row, version: 1, lotteryId: lot, appendSource: appendSourceUrl });
    expect(again.ok).toBe(false);
    const rv = (await admin.from("registration_proposal_reviews").select("decision,note").eq("proposal_id", p.row)).data ?? [];
    expect(rv).toHaveLength(1);
    expect(rv[0].note).toContain("既存に結び付け");
  });

  it("③ 照合の後に登録された似た抽選を見せ、確認なしでは結び付けない。表示していない抽選には結び付けない", async () => {
    const at = new Date(Date.now() - 3600_000).toISOString();
    const p = await mkProposal({ relation: "independent", targetId: null, action: "create_new", verified: true, candidates: [], at });
    const late = await mkLottery(new Date().toISOString());
    const c = await checkConfirmable(u1, hid, p.row, 1);
    expect(c.check.newSince.map((x) => x.id)).toContain(late);
    expect(c.check.needsAck.join()).toContain("照合の後に");
    expect((await linkProposalToLottery(u1, hid, { proposalId: p.row, version: 1, lotteryId: late, appendSource: appendSourceUrl })).ok).toBe(false); // 確認なし
    const other = await mkLottery("2026-11-01T00:00:00Z");
    expect((await linkProposalToLottery(u1, hid, { proposalId: p.row, version: 1, lotteryId: other, ack: true, appendSource: appendSourceUrl })).ok).toBe(false); // 表示していない
    expect((await linkProposalToLottery(u1, hid, { proposalId: p.row, version: 1, lotteryId: late, ack: true, appendSource: appendSourceUrl })).ok).toBe(true);
  });

  it("④' 店舗の値を登録済みの系列で系列と店舗に分ける（仮のマスターを増やさない）", async () => {
    const { splitChainStore } = await import("@/lib/server/proposals/confirm");
    const data = await loadAppData(u1, hid);
    expect(splitChainStore("架空ホビー駅前店", data)).toEqual({ chain: "架空ホビー", store: "駅前店" });
    expect(splitChainStore("架空ホビー 駅前店", data)).toEqual({ chain: "架空ホビー", store: "駅前店" });
    expect(splitChainStore("まったく別の店", data)).toEqual({ chain: "まったく別の店", store: "" });
  });

  it("④ 登録案から既存の登録フォームの下書きを作る（値はAIの出力のまま、マスターに照合）", async () => {
    const data = await loadAppData(u1, hid);
    const d = draftFromProposal({ fields: { store: { value: "架空ホビー 駅前店" }, product: { value: "拡張パック 架空の名前" }, deadline: { value: "2026-11-30 23:59" }, apply_start: { value: "2026-11-25" } }, source_urls: ["https://x.invalid/1"], apply_unit: "one_form_one" }, data, new Date("2026-11-25T00:00:00Z"));
    expect(d.input.applyDeadline).toMatchObject({ date: "2026-11-30", time: "23:59" });
    expect(d.input.items[0]?.product.name).toContain("架空の名前");
  });

  it("⑥ 同じ投稿の複数の独立した機会は、項目ごとに確定できる（1件の確定で候補全体を処理済みにせず、他の機会を隠さない）", async () => {
    const lot = await mkLottery("2026-11-20T00:00:00Z");
    const ident = { relation: "same", targetId: lot, action: "link_existing", verified: true, candidates: [{ id: lot }], at: new Date().toISOString() };
    const p1 = await mkProposal(ident);
    const p2 = await mkProposal({ relation: "independent", targetId: null, action: "create_new", verified: true, candidates: [], at: new Date().toISOString() }, 1, { cand: p1.cand, url: p1.url, item: 2 });
    expect((await checkConfirmable(u1, hid, p1.row, 1)).check.items).toBe(2);
    expect((await linkProposalToLottery(u1, hid, { proposalId: p1.row, version: 1, lotteryId: lot, appendSource: appendSourceUrl })).ok).toBe(true);
    // 候補は一覧に残る（もう1件の機会が未確定）
    expect((await admin.from("collection_candidates").select("status,lottery_id").eq("id", p1.cand).single()).data).toMatchObject({ status: "pending", lottery_id: null });
    expect((await checkConfirmable(u1, hid, p1.row, 1)).check.blockers.join()).toContain("確定済み"); // 同じ項目は二重にしない
    const c2 = await checkConfirmable(u1, hid, p2.row, 1);
    expect(c2.check.ok).toBe(true);
    // 2件目を新規に登録すると、全ての機会が確定し、候補は処理済みになる
    const data = await loadAppData(u1, hid);
    const input = draftFromProposal({ fields: { store: { value: "別店舗" }, product: { value: "拡張パック 架空の名前" }, deadline: { value: "2026-12-05 23:59" } }, source_urls: [], apply_unit: "one_form_one" }, data, new Date()).input;
    const saveFn = async (db: Db, h: string, li: typeof input) => { const r = await saveLottery(db, h, null, { ...li, isManaged: false, applications: [] } as never, null); return r.ok ? { ok: true as const, id: r.value.id } : { ok: false as const, error: r.error }; };
    const s2 = await saveProposalLottery(u1, hid, { proposalId: p2.row, version: 1, input, ack: true, actor: "t", save: saveFn, loadData: (db, h) => loadAppData(db, h) });
    expect(s2.ok).toBe(true);
    expect((await admin.from("collection_candidates").select("status").eq("id", p1.cand).single()).data?.status).toBe("auto_registered");
  });

  it("⑦ 保存の直前の検査: 同時に2回の保存は1件だけ。フォームを開いた後に同じ抽選が登録されていたら、確認なしでは保存しない", async () => {
    const p = await mkProposal({ relation: "independent", targetId: null, action: "create_new", verified: true, candidates: [], at: new Date(Date.now() + 60_000).toISOString() });
    const data = await loadAppData(u1, hid);
    const input = draftFromProposal({ fields: { store: { value: "架空ホビー 駅前店" }, product: { value: "拡張パック 架空の名前" }, deadline: { value: "2026-12-10 23:59" } }, source_urls: [], apply_unit: "one_form_one" }, data, new Date()).input;
    let saves = 0;
    const saveFn = async (db: Db, h: string, li: typeof input) => { saves++; await new Promise((r) => setTimeout(r, 300)); const r = await saveLottery(db, h, null, { ...li, isManaged: false, applications: [] } as never, null); return r.ok ? { ok: true as const, id: r.value.id } : { ok: false as const, error: r.error }; };
    const before = ((await admin.from("lotteries").select("id").eq("household_id", hid)).data ?? []).length;
    const [a1, a2] = await Promise.all([1, 2].map(() => saveProposalLottery(u1, hid, { proposalId: p.row, version: 1, input, ack: true, actor: "t", save: saveFn, loadData: (db, h) => loadAppData(db, h) }))); // 排他だけを確かめる（確認済み）
    expect([a1.ok, a2.ok].filter(Boolean)).toHaveLength(1);
    expect(saves).toBe(1);
    expect(((await admin.from("lotteries").select("id").eq("household_id", hid)).data ?? []).length).toBe(before + 1);
    // 同じ内容の別の登録案（旧方式などが先に同じ抽選を登録した状態）: 確認なしでは保存しない
    const q = await mkProposal({ relation: "independent", targetId: null, action: "create_new", verified: true, candidates: [], at: new Date(Date.now() + 60_000).toISOString() });
    const r = await saveProposalLottery(u1, hid, { proposalId: q.row, version: 1, input, ack: false, actor: "t", save: saveFn, loadData: (db, h) => loadAppData(db, h) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/同じ抽選|似た抽選/);
  });
});
