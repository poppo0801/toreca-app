/**
 * Muse取込: 登録済み抽選の系列の自己修復。店舗マスターから系列が決まるのに、抽選が「所属未確認」などの別の系列に紐付いている場合に、
 * 店舗の系列へ付け替える（人の手作業を前提にしない。取込の再送・応募反映のたびに点検索で確認する）。
 *  A 抽選の店舗の系列と抽選の系列が食い違う → 店舗の系列に合わせる
 *  B 抽選の店舗が「所属未確認」系列にあり、同じブランドの確認済み系列（直営/その他）に同名の店舗が1つだけある → その系列・店舗へ移す（応募記録の応募店舗も同じ付け替え）
 * 推測で決めない: 同名店が複数ある・確認済み系列に無いときは何もしない。アーカイブ済みの抽選・店舗は対象外。履歴（応募・当選・購入）は消さない。
 * 判定は純関数 planChainHeal に分け、書き込みだけが healLotteryChain。
 */
import type { Db } from "@/lib/server/lottery-service";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい列は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);
const nz = (x: string): string => x.normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();

export interface HealChain { id: string; brandGroup: string | null; operationKind: string | null; archived: boolean; name?: string }
export interface HealStore { id: string; chainId: string; name: string; archived: boolean }
export type HealPlan =
  | { kind: "none" }
  | { kind: "chain_only"; chainId: string }
  | { kind: "move_store"; chainId: string; storeId: string; fromStoreId: string }
  /** 確認済み系列（直営）の店舗一覧に無い店舗は「その他」（Stage 7R の利用者確認）。店舗マスター自体を「その他」系列へ移す */
  | { kind: "reparent_store"; chainId: string; storeId: string };

/** 店舗名の比較用: 先頭のブランド名・系列名（「カードボックス京都店」→「京都店」）を除く。残りが2文字未満なら除かない */
const core = (name: string, prefixes: string[]): string => {
  const n = nz(name);
  for (const p of prefixes.map(nz).filter((x) => x.length >= 2).sort((a, b) => b.length - a.length)) {
    if (n.startsWith(p) && n.length - p.length >= 2) return n.slice(p.length);
  }
  return n;
};

export function planChainHeal(lottery: { chainId: string; storeId: string | null }, store: HealStore | null, chains: HealChain[], siblingStores: HealStore[]): HealPlan {
  if (!lottery.storeId || !store || store.archived) return { kind: "none" };
  const byId = new Map(chains.map((c) => [c.id, c]));
  const lotChain = byId.get(lottery.chainId);
  const storeChain = byId.get(store.chainId);
  if (store.chainId !== lottery.chainId) {
    // A: 店舗の系列が有効なときだけ、店舗に合わせる
    return storeChain && !storeChain.archived ? { kind: "chain_only", chainId: store.chainId } : { kind: "none" };
  }
  // B: 所属未確認の系列にある店舗 → 同じブランドの確認済み系列の同名店（1つだけのとき）
  if (!lotChain || lotChain.operationKind !== "unconfirmed" || !lotChain.brandGroup) return { kind: "none" };
  const prefixes = [lotChain.brandGroup, ...chains.filter((c) => c.brandGroup === lotChain.brandGroup).map((c) => c.name ?? "")];
  const target = core(store.name, prefixes);
  const confirmed = siblingStores.filter((s) => {
    if (s.archived || s.id === store.id) return false;
    const c = byId.get(s.chainId);
    return !!c && !c.archived && c.brandGroup === lotChain.brandGroup && (c.operationKind === "direct" || c.operationKind === "other");
  });
  const hits = confirmed.filter((s) => core(s.name, prefixes) === target);
  if (hits.length === 1) return { kind: "move_store", chainId: hits[0].chainId, storeId: hits[0].id, fromStoreId: store.id };
  if (hits.length > 1) return { kind: "none" };
  // どの確認済み系列にも同名店が無い: 直営の店舗が登録済み（一覧が揃っている）なら、一覧に無い店舗は「その他」
  const directChain = chains.find((c) => !c.archived && c.brandGroup === lotChain.brandGroup && c.operationKind === "direct");
  const others = chains.filter((c) => !c.archived && c.brandGroup === lotChain.brandGroup && c.operationKind === "other");
  if (directChain && others.length === 1 && confirmed.some((s) => s.chainId === directChain.id)) return { kind: "reparent_store", chainId: others[0].id, storeId: store.id };
  return { kind: "none" };
}

/** 登録キーの系列（先頭）と、店舗の指定があれば店舗（2番目）を差し替える。形式が違えばそのまま */
export function rekeyDedupe(key: string, chainId: string, storeId: string | null): string {
  const parts = key.split("|");
  if (parts.length !== 4) return key;
  parts[0] = chainId;
  if (storeId) parts[1] = storeId;
  return parts.join("|");
}

/** 1件の抽選の系列を点検し、必要なら付け替える。直した場合は true。失敗・対象外は false（呼び出し側の処理は止めない） */
export async function healLotteryChain(db: Db, householdId: string, lotteryId: string): Promise<boolean> {
  try {
    const lr = await t(db, "lotteries").select("id,chain_id,store_id,archived_at,auto_dedupe_key").eq("household_id", householdId).eq("id", lotteryId).limit(1).maybeSingle();
    const l = lr.data as { id: string; chain_id: string; store_id: string | null; archived_at: string | null; auto_dedupe_key: string | null } | null;
    if (lr.error || !l || l.archived_at || !l.store_id) return false;
    const sr = await t(db, "stores").select("id,chain_id,name,archived_at").eq("household_id", householdId).eq("id", l.store_id).limit(1).maybeSingle();
    const s = sr.data as { id: string; chain_id: string; name: string; archived_at: string | null } | null;
    if (sr.error || !s) return false;
    const store: HealStore = { id: s.id, chainId: s.chain_id, name: s.name, archived: !!s.archived_at };
    const needChains = [l.chain_id, s.chain_id];
    let cr = await t(db, "chains").select("id,name,brand_group,operation_kind,archived_at").eq("household_id", householdId).in("id", needChains);
    let rows = (cr.data ?? []) as { id: string; name: string; brand_group: string | null; operation_kind: string | null; archived_at: string | null }[];
    let siblings: HealStore[] = [];
    const lotChainRow = rows.find((r) => r.id === l.chain_id);
    if (s.chain_id === l.chain_id && lotChainRow?.operation_kind === "unconfirmed" && lotChainRow.brand_group) {
      // 同じブランドの確認済み系列の同名店を探す（ブランド系列は少数）
      cr = await t(db, "chains").select("id,name,brand_group,operation_kind,archived_at").eq("household_id", householdId).eq("brand_group", lotChainRow.brand_group).limit(20);
      rows = (cr.data ?? []) as typeof rows;
      const ids = rows.map((r) => r.id);
      const st = await t(db, "stores").select("id,chain_id,name,archived_at").eq("household_id", householdId).in("chain_id", ids).limit(1000);
      siblings = ((st.data ?? []) as { id: string; chain_id: string; name: string; archived_at: string | null }[]).map((x) => ({ id: x.id, chainId: x.chain_id, name: x.name, archived: !!x.archived_at }));
    }
    const chains: HealChain[] = rows.map((r) => ({ id: r.id, name: r.name, brandGroup: r.brand_group, operationKind: r.operation_kind, archived: !!r.archived_at }));
    const plan = planChainHeal({ chainId: l.chain_id, storeId: l.store_id }, store, chains, siblings);
    if (plan.kind === "none") return false;
    const patch: Record<string, unknown> = plan.kind === "chain_only" || plan.kind === "reparent_store" ? { chain_id: plan.chainId } : { chain_id: plan.chainId, store_id: plan.storeId };
    // 登録キー（系列|店舗|商品|締切）も新しい系列・店舗に合わせる。他の抽選と衝突するとき（一意索引）は更新自体を行わない
    if (l.auto_dedupe_key) patch.auto_dedupe_key = rekeyDedupe(l.auto_dedupe_key, plan.chainId, plan.kind === "move_store" ? plan.storeId : null);
    if (plan.kind === "reparent_store") {
      const mv = await t(db, "stores").update({ chain_id: plan.chainId }).eq("household_id", householdId).eq("id", plan.storeId);
      if (mv.error) return false;
    }
    const up = await t(db, "lotteries").update(patch).eq("household_id", householdId).eq("id", lotteryId);
    if (up.error) return false;
    if (plan.kind === "move_store") await t(db, "applications").update({ applied_store_id: plan.storeId }).eq("household_id", householdId).eq("lottery_id", lotteryId).eq("applied_store_id", plan.fromStoreId);
    return true;
  } catch {
    return false; // 修復は補助。失敗しても取込・応募反映は止めない
  }
}
