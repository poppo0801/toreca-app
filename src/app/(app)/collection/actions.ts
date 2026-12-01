"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { CONDITION_ERROR, isAllowedCondition } from "@/lib/card-condition";
import { cardInputSchema, holdingInputSchema, priceInputSchema, type CardInput, type HoldingInput, type PriceInput } from "@/lib/collection-input";
import type { CardRow, OrderRow, FavoriteRow, HoldingRow, MarketPriceRow, MarketStatusRow, PriceRow } from "@/lib/collection";
import { DEFAULT_MULTIPLIERS, validateMultipliers, type ConditionMultipliers } from "@/lib/condition-value";
import { createClient } from "@/lib/supabase/server";

/**
 * コレクションの読み書き。ログイン必須・自世帯のみ（RLS）。入力は必ずサーバーで再検証する。
 * 削除はアーカイブ（archived_at）。カードの削除・所有記録の削除は別の操作で、購入記録・収支には一切触れない。
 */
type R<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const uuid = z.uuid();

async function ctx() {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return null;
    return supabase;
  } catch {
    return null;
  }
}
type Db = NonNullable<Awaited<ReturnType<typeof ctx>>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい表・RPCは生成型に無い場合がある
const any = (db: Db) => db as any;

const THUMB_TTL = 60 * 60;

/** 一覧の画像URL（Stage 6R）。期限つきURLではなく、内容で決まる固定URL（ブラウザが長期間キャッシュできる） */
const thumbUrlOf = (id: string, path: string) => `/api/card-image/${id}?v=${createHash("sha1").update(path).digest("hex").slice(0, 12)}&s=thumb&p=${encodeURIComponent(path)}`;

export interface CollectionData {
  cards: CardRow[];
  holdings: HoldingRow[];
  prices: PriceRow[];
  /** 取得した相場（手動の参考相場とは別） */
  market: MarketPriceRow[];
  /** カードごとの相場の取得状況（取得を試みたもの） */
  status: MarketStatusRow[];
  /** 直近の相場更新の結果（失敗の表示用。取得済みの価格は失敗しても消えない） */
  lastRun: MarketRunInfo | null;
  /** 相場更新でBOXとして照合する商品の数（商品マスターの有効な件数） */
  boxProductCount: number;
  favorites: FavoriteRow[];
  /** サムネイルの保存先 → 画像のURL（内容で決まる固定URL） */
  thumbUrls: Record<string, string>;
  /** プロフィール別の「標準」並び順（保存されたものだけ） */
  orders: OrderRow[];
  /** 状態別の評価倍率（%）。未設定の世帯は既定値 */
  multipliers: ConditionMultipliers;
}

export interface MarketRunInfo {
  ok: boolean;
  errorKind: string | null;
  errorMessage: string;
  at: string;
}

export async function loadCollectionAction(): Promise<R<{ data: CollectionData }>> {
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const [c, h, p, f, mk, cm, od, st, run, pc] = await Promise.all([
    any(db).from("card_masters").select("*").is("archived_at", null).order("created_at", { ascending: false }).limit(5000),
    any(db).from("card_holdings").select("*").is("archived_at", null).limit(20000),
    any(db).from("card_prices").select("*").order("confirmed_on", { ascending: false }).limit(20000),
    any(db).from("card_favorites").select("profile_id,card_id,rank").limit(20000),
    any(db).from("card_market_prices").select("*").limit(20000),
    any(db).from("condition_multipliers").select("a_pct,b_pct,c_pct").maybeSingle(),
    any(db).from("card_display_orders").select("profile_id,card_id,position").limit(50000),
    any(db).from("market_status").select("subject_id,status,sale_ok,buyback_ok,reason,checked_at").eq("subject", "card").limit(20000),
    any(db).from("market_update_runs").select("ok,error_kind,error_message,created_at").order("created_at", { ascending: false }).limit(1),
    any(db).from("products").select("id", { count: "exact", head: true }).is("archived_at", null),
  ]);
  if (c.error || h.error || p.error || f.error) return fail("コレクションを取得できませんでした");
  const cards: CardRow[] = c.data.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    name: r.name as string,
    cardNumber: r.card_number as string,
    setCode: r.set_code as string,
    rarity: r.rarity as string,
    cardType: r.card_type as string,
    productName: r.product_name as string,
    imagePath: (r.image_path as string) ?? null,
    thumbPath: (r.thumb_path as string) ?? null,
    imageSha: (r.image_sha256 as string) ?? null,
    sourceUrl: (r.source_url as string) ?? null,
    analysisRunId: (r.analysis_run_id as string) ?? null,
    createdAt: r.created_at as string,
  }));
  const ids = new Set(cards.map((x) => x.id));
  const holdings: HoldingRow[] = h.data
    .filter((r: Record<string, unknown>) => ids.has(r.card_id as string))
    .map((r: Record<string, unknown>) => ({
      id: r.id as string,
      cardId: r.card_id as string,
      quantity: r.quantity as number,
      acquiredOn: (r.acquired_on as string) ?? null,
      unitPriceYen: (r.unit_price_yen as number) ?? null,
      source: r.source as string,
      chainId: (r.chain_id as string) ?? null,
      storeId: (r.store_id as string) ?? null,
      condition: r.condition as string,
      note: r.note as string,
      purchaseId: (r.purchase_id as string) ?? null,
      createdAt: r.created_at as string,
    }));
  const prices: PriceRow[] = p.data
    .filter((r: Record<string, unknown>) => ids.has(r.card_id as string))
    .map((r: Record<string, unknown>) => ({
      id: r.id as string,
      cardId: r.card_id as string,
      kind: r.kind as "sale" | "buyback",
      amountYen: r.amount_yen as number,
      confirmedOn: r.confirmed_on as string,
      source: r.source as string,
      sourceUrl: (r.source_url as string) ?? null,
      createdAt: r.created_at as string,
    }));
  // 取得した相場の表が無い・読めない場合も、コレクション自体は表示する
  const market: MarketPriceRow[] = mk.error
    ? []
    : (mk.data as Record<string, unknown>[]).map((r) => ({
        cardId: r.card_id as string,
        kind: r.kind as "sale" | "buyback",
        conditionGrade: ((r.condition_grade as string) ?? "A") as "A" | "B" | "C",
        medianYen: r.median_yen as number,
        lowYen: r.low_yen as number,
        highYen: r.high_yen as number,
        sampleCount: r.sample_count as number,
        outlierCount: (r.outlier_count as number) ?? 0,
        shops: (r.shops as MarketPriceRow["shops"]) ?? [],
        source: (r.source as string) ?? "",
        sourceUrl: (r.source_url as string) ?? null,
        csvUpdatedAt: (r.csv_updated_at as string) ?? null,
        fetchedAt: r.fetched_at as string,
      }));
  const favorites: FavoriteRow[] = f.data.map((r: Record<string, unknown>) => ({ profileId: r.profile_id as string, cardId: r.card_id as string, rank: r.rank as number }));
  // サムネイルは固定URL（画像の署名の発行という通信が不要になり、ブラウザのキャッシュも効く）。詳細用の大きい画像は、開いたときに取得する
  const thumbUrls: Record<string, string> = {};
  for (const x of cards) if (x.thumbPath) thumbUrls[x.thumbPath] = thumbUrlOf(x.id, x.thumbPath);
  const orders: OrderRow[] = od.error ? [] : (od.data as { profile_id: string; card_id: string; position: number }[]).map((r) => ({ profileId: r.profile_id, cardId: r.card_id, position: r.position }));
  const multipliers: ConditionMultipliers = !cm.error && cm.data ? { A: cm.data.a_pct, B: cm.data.b_pct, C: cm.data.c_pct } : DEFAULT_MULTIPLIERS;
  // 取得状況の表が無い・読めない場合も、コレクション自体は表示する
  const status: MarketStatusRow[] = st.error ? [] : (st.data as Record<string, unknown>[]).filter((r) => ids.has(r.subject_id as string)).map((r) => ({ subjectId: r.subject_id as string, status: r.status as MarketStatusRow["status"], saleOk: !!r.sale_ok, buybackOk: !!r.buyback_ok, reason: (r.reason as string) ?? "", checkedAt: r.checked_at as string }));
  const lr = !run.error && run.data && run.data.length > 0 ? (run.data[0] as Record<string, unknown>) : null;
  const lastRun: MarketRunInfo | null = lr ? { ok: !!lr.ok, errorKind: (lr.error_kind as string) ?? null, errorMessage: (lr.error_message as string) ?? "", at: lr.created_at as string } : null;
  return { ok: true, data: { cards, holdings, prices, market, status, lastRun, boxProductCount: pc.error ? 0 : (pc.count ?? 0), favorites, thumbUrls, multipliers, orders } };
}

/** 詳細表示用の大きい画像のURL（自世帯のパスだけ） */
export async function getCardImageUrlAction(path: string): Promise<R<{ url: string }>> {
  if (!/^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,120}$/.test(path)) return fail("画像の場所が正しくありません");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { data, error } = await db.storage.from("card-images").createSignedUrl(path, THUMB_TTL);
  if (error || !data) return fail("画像を取得できませんでした");
  return { ok: true, url: data.signedUrl };
}

const cardRow = (c: z.output<typeof cardInputSchema>) => ({
  name: c.name,
  card_number: c.cardNumber,
  set_code: c.setCode,
  rarity: c.rarity,
  card_type: c.cardType,
  product_name: c.productName,
  product_id: c.productId,
  image_path: c.imagePath || null,
  thumb_path: c.thumbPath || null,
  image_sha256: c.imageSha || null,
  source_url: c.sourceUrl || null,
  analysis_run_id: c.analysisRunId,
});
const holdingRow = (h: z.output<typeof holdingInputSchema>) => ({
  quantity: h.quantity,
  acquired_on: h.acquiredOn || null,
  unit_price_yen: h.unitPriceYen,
  source: h.source,
  chain_id: h.chainId,
  store_id: h.storeId,
  condition: h.condition,
  note: h.note,
  purchase_id: h.purchaseId,
});

function mapError(e: { code?: string; message?: string }): string {
  if (e.code === "23505") return "同じ商品コード・カード番号・レアリティのカードが既に登録されています（既存のカードに所有記録を追加してください）";
  if (e.code === "23503") return "関連するデータが見つかりません";
  if (e.code === "23514") return "入力内容が正しくありません";
  return "保存できませんでした";
}

/** 画像の保存先のうち、他のカードが使っていないものを Storage から消す */
async function removeUnusedImages(db: Db, paths: (string | null)[], exceptCardId: string) {
  const list = [...new Set(paths.filter((x): x is string => !!x))];
  if (list.length === 0) return;
  const { data } = await any(db).from("card_masters").select("image_path,thumb_path").neq("id", exceptCardId).is("archived_at", null).or(list.map((p) => `image_path.eq.${p},thumb_path.eq.${p}`).join(","));
  const used = new Set((data ?? []).flatMap((r: { image_path: string | null; thumb_path: string | null }) => [r.image_path, r.thumb_path]));
  const unused = list.filter((p) => !used.has(p));
  if (unused.length > 0) await db.storage.from("card-images").remove(unused);
}

/** カードを新規登録（最初の所有記録つき）、または既存のカードへ所有記録を追加する */
export async function saveCardAction(input: { cardId: string | null; card: CardInput; holding: HoldingInput | null }, actor: string | null): Promise<R<{ cardId: string }>> {
  if (actor !== null && !uuid.safeParse(actor).success) return fail("リクエストが不正です");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const holding = input.holding ? holdingInputSchema.safeParse(input.holding) : null;
  if (holding && !holding.success) return fail(holding.error.issues[0]?.message ?? "入力内容を確認してください");
  if (holding?.success && !isAllowedCondition(holding.data.condition)) return fail(CONDITION_ERROR);
  let card: z.output<typeof cardInputSchema> | null = null;
  if (input.cardId === null) {
    const p = cardInputSchema.safeParse(input.card);
    if (!p.success) return fail(p.error.issues[0]?.message ?? "入力内容を確認してください");
    card = p.data;
    // 同じ画像（内容が同じ）が既にあれば、その保存先を使い回す（重複保存の抑制）
    if (card.imageSha) {
      const { data: same } = await any(db).from("card_masters").select("image_path,thumb_path").eq("image_sha256", card.imageSha).is("archived_at", null).limit(1).maybeSingle();
      if (same?.image_path && same.image_path !== card.imagePath) {
        await db.storage.from("card-images").remove([card.imagePath, card.thumbPath].filter(Boolean));
        card = { ...card, imagePath: same.image_path, thumbPath: same.thumb_path ?? "" };
      }
    }
  } else if (!uuid.safeParse(input.cardId).success) return fail("リクエストが不正です");
  const { data, error } = await any(db).rpc("save_card_with_holding", {
    p: { card_id: input.cardId, card: card ? cardRow(card) : null, holding: holding?.success ? holdingRow(holding.data) : null },
    p_actor: actor,
  });
  if (error) return fail(mapError(error));
  return { ok: true, cardId: data as string };
}

export async function updateCardAction(cardId: string, input: CardInput, actor: string | null): Promise<R> {
  if (!uuid.safeParse(cardId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  const p = cardInputSchema.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "入力内容を確認してください");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { data: old } = await any(db).from("card_masters").select("image_path,thumb_path").eq("id", cardId).maybeSingle();
  const { error } = await any(db).from("card_masters").update({ ...cardRow(p.data), updated_by_profile_id: actor }).eq("id", cardId);
  if (error) return fail(mapError(error));
  if (old) await removeUnusedImages(db, [old.image_path !== (p.data.imagePath || null) ? old.image_path : null, old.thumb_path !== (p.data.thumbPath || null) ? old.thumb_path : null], cardId);
  return { ok: true };
}

export async function addHoldingAction(cardId: string, input: HoldingInput, actor: string | null): Promise<R> {
  const r = await saveCardAction({ cardId, card: { name: "-" }, holding: input }, actor);
  return r.ok ? { ok: true } : r;
}

export async function updateHoldingAction(holdingId: string, input: HoldingInput, actor: string | null): Promise<R> {
  if (!uuid.safeParse(holdingId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  const p = holdingInputSchema.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "入力内容を確認してください");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  // 状態は5段階のみ。ただし、いま保存されている旧表記のままなら（選び直すまで）そのまま残せる
  const cur = await any(db).from("card_holdings").select("condition").eq("id", holdingId).is("archived_at", null).maybeSingle();
  if (!isAllowedCondition(p.data.condition, (cur.data?.condition as string | undefined) ?? null)) return fail(CONDITION_ERROR);
  const { error } = await any(db).from("card_holdings").update({ ...holdingRow(p.data), updated_by_profile_id: actor }).eq("id", holdingId).is("archived_at", null);
  return error ? fail(mapError(error)) : { ok: true };
}

/** 取得記録1件の削除（アーカイブ）。カード自体・購入記録・収支は残る */
export async function deleteHoldingAction(holdingId: string, actor: string | null): Promise<R> {
  if (!uuid.safeParse(holdingId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { error } = await any(db).from("card_holdings").update({ archived_at: new Date().toISOString(), updated_by_profile_id: actor }).eq("id", holdingId);
  return error ? fail("削除できませんでした") : { ok: true };
}

/** カードの削除（カード・所有記録をアーカイブ、お気に入りを解除）。購入記録・収支は削除しない。画像は他のカードが使っていなければ消す */
export async function deleteCardAction(cardId: string, actor: string | null): Promise<R> {
  if (!uuid.safeParse(cardId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { data: card } = await any(db).from("card_masters").select("image_path,thumb_path").eq("id", cardId).maybeSingle();
  if (!card) return fail("カードが見つかりません");
  const now = new Date().toISOString();
  const a = await any(db).from("card_holdings").update({ archived_at: now, updated_by_profile_id: actor }).eq("card_id", cardId).is("archived_at", null);
  if (a.error) return fail("削除できませんでした");
  const b = await any(db).from("card_masters").update({ archived_at: now, updated_by_profile_id: actor }).eq("id", cardId);
  if (b.error) return fail("削除できませんでした");
  await any(db).from("card_favorites").delete().eq("card_id", cardId);
  await removeUnusedImages(db, [card.image_path, card.thumb_path], cardId);
  return { ok: true };
}

export async function addPriceAction(cardId: string, input: PriceInput, actor: string | null): Promise<R> {
  if (!uuid.safeParse(cardId).success || (actor !== null && !uuid.safeParse(actor).success)) return fail("リクエストが不正です");
  const p = priceInputSchema.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "入力内容を確認してください");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const hh = await any(db).from("card_masters").select("household_id").eq("id", cardId).maybeSingle();
  if (!hh.data) return fail("カードが見つかりません");
  const { error } = await any(db).from("card_prices").insert({
    household_id: hh.data.household_id,
    card_id: cardId,
    kind: p.data.kind,
    amount_yen: p.data.amountYen,
    confirmed_on: p.data.confirmedOn,
    source: p.data.source,
    source_url: p.data.sourceUrl || null,
    updated_by_profile_id: actor,
  });
  return error ? fail(mapError(error)) : { ok: true };
}

/** お気に入りの切替（プロフィールごと）。ONにすると末尾の順位になる */
export async function setFavoriteAction(profileId: string, cardId: string, on: boolean): Promise<R> {
  if (!uuid.safeParse(profileId).success || !uuid.safeParse(cardId).success) return fail("リクエストが不正です");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  if (!on) {
    const { error } = await any(db).from("card_favorites").delete().eq("profile_id", profileId).eq("card_id", cardId);
    return error ? fail("更新できませんでした") : { ok: true };
  }
  const hh = await any(db).from("card_masters").select("household_id").eq("id", cardId).maybeSingle();
  if (!hh.data) return fail("カードが見つかりません");
  const { data: last } = await any(db).from("card_favorites").select("rank").eq("profile_id", profileId).order("rank", { ascending: false }).limit(1).maybeSingle();
  const { error } = await any(db)
    .from("card_favorites")
    .upsert({ household_id: hh.data.household_id, profile_id: profileId, card_id: cardId, rank: (last?.rank ?? -1) + 1 }, { onConflict: "profile_id,card_id", ignoreDuplicates: true });
  return error ? fail("更新できませんでした") : { ok: true };
}

/** お気に入りの並び順を、指定した順に付け直す（他のプロフィールには影響しない） */
export async function reorderFavoritesAction(profileId: string, cardIds: string[]): Promise<R> {
  const ids = z.array(z.uuid()).max(5000).safeParse(cardIds);
  if (!uuid.safeParse(profileId).success || !ids.success || new Set(ids.data).size !== ids.data.length) return fail("リクエストが不正です");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { data: cur, error } = await any(db).from("card_favorites").select("id,card_id").eq("profile_id", profileId);
  if (error) return fail("更新できませんでした");
  const byCard = new Map((cur ?? []).map((r: { id: string; card_id: string }) => [r.card_id, r.id]));
  let rank = 0;
  for (const cid of ids.data) {
    const id = byCard.get(cid);
    if (!id) continue;
    const u = await any(db).from("card_favorites").update({ rank }).eq("id", id);
    if (u.error) return fail("更新できませんでした");
    rank++;
  }
  return { ok: true };
}

/**
 * プロフィール別の「標準」並び順を保存する（Stage 6R）。そのプロフィールの順序をまとめて置き換える（DB関数・1トランザクション）。
 * カード・所有記録・お気に入り・登録日・価格は変更しない。
 */
export async function reorderCardsAction(profileId: string, cardIds: string[]): Promise<R> {
  const ids = z.array(z.uuid()).max(20000).safeParse(cardIds);
  if (!uuid.safeParse(profileId).success || !ids.success || new Set(ids.data).size !== ids.data.length) return fail("リクエストが不正です");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { error } = await any(db).rpc("set_card_display_order", { p_profile: profileId, p_cards: ids.data });
  return error ? fail("並び順を保存できませんでした") : { ok: true };
}

/** 状態別の評価倍率（%）を保存する。基準相場・取得相場・手動価格は変更しない（評価額の計算にだけ使う） */
export async function saveConditionMultipliersAction(input: unknown): Promise<R<{ multipliers: ConditionMultipliers }>> {
  const m = validateMultipliers(input);
  if (!m) return fail("倍率は1〜200の整数（%）で入力してください");
  const db = await ctx();
  if (!db) return fail("ログインが必要です");
  const { data: hh } = await any(db).from("card_masters").select("household_id").limit(1).maybeSingle();
  let householdId = hh?.household_id as string | undefined;
  if (!householdId) {
    const { data: p } = await any(db).from("profiles").select("household_id").limit(1).maybeSingle();
    householdId = p?.household_id as string | undefined;
  }
  if (!householdId) return fail("世帯を特定できませんでした");
  const { error } = await any(db).from("condition_multipliers").upsert({ household_id: householdId, a_pct: m.A, b_pct: m.B, c_pct: m.C, updated_at: new Date().toISOString() }, { onConflict: "household_id" });
  return error ? fail("保存できませんでした") : { ok: true, multipliers: m };
}
