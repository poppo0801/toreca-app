/**
 * UI・機能改善（2026-12）の結合テスト（実Supabase・RLS適用下。架空データのみ）。npm run test:db
 *  ①状態ランク「不明」 ②受取の実際の購入数量（mark_purchased p_quantities） ③当選の辞退と取り消し（記録は残る）
 *  ⑤コレクションの購入元（系列＋店舗） ⑥会員番号の自由入力（系列なし）
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMPTY_FLEX } from "@/lib/lottery-input";
import { declineAward, setFulfillment, undoDeclineAward, type Db } from "@/lib/server/lottery-service";
import { mkApplication } from "./helpers/application";
import { saveLegacy as saveLottery, type LegacyInput } from "./helpers/legacy";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい列・RPCは生成型に無い
type AnyDb = any;
const flex = (date: string) => ({ precision: "date_only" as const, date, time: "" });

describe.skipIf(!dbTestsEnabled)("UI・機能改善（2026-12）", () => {
  const admin = adminClient();
  const userIds: string[] = [];
  let u1: Db;
  let u2: Db;
  let hid: string;
  let profile: string;
  let chainId: string;
  let storeId: string;
  let boxProduct: string;
  let packProduct: string;

  const lottery = async (items: LegacyInput["items"]): Promise<{ id: string; itemIds: string[] }> => {
    const input: LegacyInput = {
      chainId,
      storeId,
      campaignId: null,
      newCampaign: null,
      items,
      applyStart: flex("2026-11-01"),
      applyDeadline: flex("2026-11-05"),
      resultDate: EMPTY_FLEX,
      procedureDeadline: EMPTY_FLEX,
      receiveMethod: "store",
      applyMethod: "web",
      conditionsText: "",
      verificationText: "",
      announcementMethod: "",
      announcementUrl: "",
      sourceUrls: [],
      eventState: "open",
      limitBasis: "account",
      limitMaxCount: 1,
      memo: "",
      applications: [],
      appliedAt: "",
    };
    const r = await saveLottery(u1, hid, null, input, profile);
    expect(r.ok, (r as { error?: string }).error).toBe(true);
    const id = (r as { value: { id: string } }).value.id;
    const itemIds = ((await (u1 as AnyDb).from("lottery_items").select("id,product_id").eq("lottery_id", id).order("created_at")).data as { id: string; product_id: string }[]).map((x) => x.id);
    return { id, itemIds };
  };
  const wonApp = async (lotteryId: string): Promise<string> => {
    const app = await mkApplication(u1, hid, chainId, lotteryId);
    expect((await (u1 as AnyDb).from("applications").update({ result_status: "won", result_confirmed_at: new Date().toISOString() }).eq("id", app)).error).toBeNull();
    return app;
  };
  const items = async (appId: string) => {
    const p = (await (u1 as AnyDb).from("purchases").select("id").eq("application_id", appId)).data as { id: string }[];
    if (!p.length) return null;
    return ((await (u1 as AnyDb).from("purchase_items").select("quantity,unit,amount_paid,lottery_item_id").eq("purchase_id", p[0].id)).data ?? []) as { quantity: number; unit: string; amount_paid: number | null; lottery_item_id: string }[];
  };

  beforeAll(async () => {
    const a = await signInTestUser(admin, "ui2612", 1);
    const b = await signInTestUser(admin, "ui2612", 2);
    userIds.push(a.userId, b.userId);
    u1 = a.db;
    u2 = b.db;
    hid = (await u1.rpc("bootstrap_household")).data as string;
    await u2.rpc("bootstrap_household");
    profile = ((await u1.from("profiles").select("id").order("sort_order")).data as { id: string }[])[0].id;
    chainId = (await u1.from("chains").insert({ household_id: hid, name: "テスト系列2612" }).select("id").single()).data!.id;
    storeId = (await u1.from("stores").insert({ household_id: hid, chain_id: chainId, name: "テスト店2612" }).select("id").single()).data!.id;
    boxProduct = (await (u1 as AnyDb).from("products").insert({ household_id: hid, official_name: "テストBOX2612", packs_per_box: 30, list_price_box: 5400 }).select("id").single()).data!.id;
    packProduct = (await (u1 as AnyDb).from("products").insert({ household_id: hid, official_name: "テストパック2612", list_price_pack: 180 }).select("id").single()).data!.id;
  });
  afterAll(async () => {
    await cleanupTestUsers(admin, userIds);
  });

  it("①状態ランク「不明」を受け付ける（151図鑑・相場調査メモ）。それ以外の値は従来どおり拒否", async () => {
    const db = u1 as AnyDb;
    expect((await db.from("zukan_price_records").insert({ household_id: hid, profile_id: profile, dex_no: 25, card_name: "ピカチュウ", store_name: "店", chain_name: "系列", condition: "不明", price_yen: 100 })).error).toBeNull();
    const card = (await db.from("market_cards").insert({ household_id: hid, profile_id: profile, name: "テスト", set_name: "S", card_number: "1/1", rarity: "AR" }).select("id").single()).data!.id;
    expect((await db.from("market_prices").insert({ household_id: hid, profile_id: profile, card_id: card, store_name: "店", chain_name: "系列", condition: "不明", price_yen: 100 })).error).toBeNull();
    expect((await db.from("zukan_cards").insert({ household_id: hid, profile_id: profile, dex_no: 25, card_name: "ピカチュウ", acquire_method: "pack_opening", condition: "不明" })).error).toBeNull();
    for (const bad of ["?", "A+", "E"]) expect((await db.from("market_prices").insert({ household_id: hid, profile_id: profile, card_id: card, store_name: "店", chain_name: "系列", condition: bad, price_yen: 1 })).error).not.toBeNull();
  });

  it("②受取: 20パックの当選で実際は10パック → 購入記録は10パック・定価の仮入力も10パック分。省略時は抽選の数量（1BOX）", async () => {
    const pack = await lottery([{ productId: packProduct, quantity: 20, unit: "pack" }]);
    const a1 = await wonApp(pack.id);
    const r = await setFulfillment(u1, a1, "purchased", profile, { [pack.itemIds[0]]: 10 });
    expect(r.ok, (r as { error?: string }).error).toBe(true);
    expect(await items(a1)).toEqual([{ quantity: 10, unit: "pack", amount_paid: 1800, lottery_item_id: pack.itemIds[0] }]);
    // 1BOX: 数量の指定なし → 従来どおり1BOX
    const box = await lottery([{ productId: boxProduct, quantity: 1, unit: "box" }]);
    const a2 = await wonApp(box.id);
    expect((await setFulfillment(u1, a2, "purchased", profile)).ok).toBe(true);
    expect(await items(a2)).toEqual([{ quantity: 1, unit: "box", amount_paid: 5400, lottery_item_id: box.itemIds[0] }]);
  });

  it("②受取: 購入できる数量を超える・全て0・他の抽選の商品は拒否し、何も作らない（受取状態も変えない）", async () => {
    const l = await lottery([{ productId: boxProduct, quantity: 2, unit: "box" }]);
    const a = await wonApp(l.id);
    expect((await setFulfillment(u1, a, "purchased", profile, { [l.itemIds[0]]: 3 })).ok).toBe(false);
    expect((await setFulfillment(u1, a, "purchased", profile, { [l.itemIds[0]]: 0 })).ok).toBe(false);
    expect((await setFulfillment(u1, a, "purchased", profile, { [crypto.randomUUID()]: 1 })).ok).toBe(false);
    expect(await items(a)).toBeNull();
    expect(((await (u1 as AnyDb).from("applications").select("fulfillment_status").eq("id", a).single()).data as { fulfillment_status: string }).fulfillment_status).toBe("none");
    expect((await setFulfillment(u1, a, "purchased", profile, { [l.itemIds[0]]: 1 })).ok).toBe(true);
    expect((await items(a))!.map((i) => i.quantity)).toEqual([1]);
  });

  it("③辞退: 受取状態=辞退・購入記録なし・辞退の記録（系列・店舗・利用者・日時）。取り消しで元に戻り、記録は残る。受取済みは辞退不可", async () => {
    const l = await lottery([{ productId: boxProduct, quantity: 1, unit: "box" }]);
    const a = await wonApp(l.id);
    expect((await declineAward(u1, a, profile)).ok).toBe(true);
    expect((await declineAward(u1, a, profile)).ok).toBe(true); // 二重に押しても1件
    const db = u1 as AnyDb;
    expect(((await db.from("applications").select("fulfillment_status,result_status").eq("id", a).single()).data as Record<string, string>)).toMatchObject({ fulfillment_status: "declined", result_status: "won" });
    expect(await items(a)).toBeNull();
    const d = (await db.from("award_declines").select("*").eq("application_id", a)).data as Record<string, unknown>[];
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ lottery_id: l.id, chain_id: chainId, store_id: storeId, chain_name: "テスト系列2612", store_name: "テスト店2612", profile_id: profile, declined_by_profile_id: profile, prev_fulfillment: "none", revoked_at: null });
    // 辞退中は受取を記録できない
    expect((await setFulfillment(u1, a, "purchased", profile)).ok).toBe(false);
    // 取り消し: 状態は戻り、記録は残る（取り消した日時つき）
    expect((await undoDeclineAward(u1, a, profile)).ok).toBe(true);
    expect(((await db.from("applications").select("fulfillment_status").eq("id", a).single()).data as Record<string, string>).fulfillment_status).toBe("none");
    const d2 = (await db.from("award_declines").select("revoked_at").eq("application_id", a)).data as { revoked_at: string | null }[];
    expect(d2).toHaveLength(1);
    expect(d2[0].revoked_at).not.toBeNull();
    // 受取済みは辞退できない
    expect((await setFulfillment(u1, a, "purchased", profile)).ok).toBe(true);
    expect((await declineAward(u1, a, profile)).ok).toBe(false);
    // 他の世帯からは見えない・操作できない
    expect(((await (u2 as AnyDb).from("award_declines").select("id")).data ?? []).length).toBe(0);
    expect((await (u2 as AnyDb).rpc("decline_award", { p_application_id: a, p_actor: null })).error).not.toBeNull();
  });

  it("⑤コレクションの購入元: 系列・店舗のIDと表示名を保存できる（他世帯の系列は参照できない）", async () => {
    const db = u1 as AnyDb;
    const id = (await db.rpc("save_card_with_holding", { p: { card_id: null, card: { name: "テストカード", card_number: "001/100", set_code: "SV1", rarity: "SR" }, holding: { quantity: 1, acquired_on: "", unit_price_yen: 500, source: "テスト系列2612 テスト店2612", chain_id: chainId, store_id: storeId, condition: "S", note: "", purchase_id: null } }, p_actor: profile })).data as string;
    const h = (await db.from("card_holdings").select("source,chain_id,store_id,condition").eq("card_id", id).single()).data;
    expect(h).toEqual({ source: "テスト系列2612 テスト店2612", chain_id: chainId, store_id: storeId, condition: "S" });
    const other = (await (u2 as AnyDb).from("chains").insert({ household_id: (await (u2 as AnyDb).rpc("bootstrap_household")).data, name: "他世帯系列" }).select("id").single()).data!.id;
    expect((await db.from("card_holdings").update({ chain_id: other }).eq("card_id", id)).error).not.toBeNull();
  });

  it("⑥会員番号の自由入力: 系列なし＋名称で登録できる（200文字まで）。名称なしは拒否。系列の会員番号は従来どおり64文字まで", async () => {
    const db = u1 as AnyDb;
    expect((await db.from("member_numbers").insert({ household_id: hid, profile_id: profile, chain_id: null, label: "メール", member_no: "a".repeat(150) + "@example.com" })).error).toBeNull();
    expect((await db.from("member_numbers").insert({ household_id: hid, profile_id: profile, chain_id: null, label: "", member_no: "x" })).error).not.toBeNull();
    expect((await db.from("member_numbers").insert({ household_id: hid, profile_id: profile, chain_id: chainId, member_no: "1".repeat(65) })).error).not.toBeNull();
    expect((await db.from("member_numbers").insert({ household_id: hid, profile_id: profile, chain_id: chainId, member_no: "0012" })).error).toBeNull();
    expect(((await (u2 as AnyDb).from("member_numbers").select("id")).data ?? []).length).toBe(0);
  });

  it("⑦受取日: 後日に記録しても、購入記録（収支）・BOXコレクションの購入日は指定した受取日（月をまたいでも受取日の月）。未来の日付は拒否", async () => {
    const db = u1 as AnyDb;
    const jstDay = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
    const box = await lottery([{ productId: boxProduct, quantity: 1, unit: "box" }]);
    const a = await wonApp(box.id);
    const future = jstDay(new Date(Date.now() + 3 * 86_400_000).toISOString());
    const bad = await setFulfillment(u1, a, "purchased", profile, undefined, future);
    expect(bad.ok).toBe(false);
    expect((await db.from("purchases").select("id").eq("application_id", a)).data).toHaveLength(0); // 何も作らない
    const r = await setFulfillment(u1, a, "purchased", profile, undefined, "2026-11-28");
    expect(r.ok, (r as { error?: string }).error).toBe(true);
    const p = (await db.from("purchases").select("id,purchased_at,purchased_date,created_at").eq("application_id", a).single()).data as { id: string; purchased_at: string; purchased_date: string | null; created_at: string };
    expect(jstDay(p.purchased_at)).toBe("2026-11-28"); // 収支・購入記録の日付（月は11月）
    expect(jstDay(p.created_at)).not.toBe("2026-11-28"); // システムの作成日時とは別
    const pi = (await db.from("purchase_items").select("id").eq("purchase_id", p.id).single()).data as { id: string };
    const lot = (await db.from("box_lots").select("acquired_on").eq("purchase_item_id", pi.id).maybeSingle()).data as { acquired_on: string } | null;
    if (lot) expect(lot.acquired_on).toBe("2026-11-28"); // BOXコレクションの購入日
    // BOXの受取画面で受取日を直すと、購入記録の日付も合わせる
    const { recordBoxReceipt } = await import("@/lib/server/box-service");
    expect((await recordBoxReceipt(u1, pi.id, "2026-11-27", [{ state: "shrink", quantity: 1 }], profile)).ok).toBe(true);
    expect(jstDay(((await db.from("purchases").select("purchased_at").eq("id", p.id).single()).data as { purchased_at: string }).purchased_at)).toBe("2026-11-27");
    if (lot) expect(((await db.from("box_lots").select("acquired_on").eq("purchase_item_id", pi.id).single()).data as { acquired_on: string }).acquired_on).toBe("2026-11-27");
  });
});
