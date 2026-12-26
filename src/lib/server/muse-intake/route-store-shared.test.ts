import { describe, expect, it } from "vitest";
import { applyForItem } from "./applications";
import { buildInput, findRegisteredLottery, resolveMasters, routeItem, RouteContext, type StoreEntry } from "./register";
import { assessItem } from "./sufficiency";
import { validateItem, type ValidItem } from "./validate";
import { autoDedupeKey } from "@/lib/lottery-dedupe-key";

// 同一URL・店舗別の案件（ドラゴンスター9店相当）の合成データ。1つの候補を9つの提案が共有し、候補の lottery_id は最初の店舗の抽選だけを指す。
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const filters: [string, unknown][] = [];
    let patch: Row | null = null;
    const rows = () => (tables[name] ??= []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      is: () => q, limit: () => q,
      update: (p: Row) => { patch = p; return q; },
      maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => {
        const hit = rows();
        if (patch) hit.forEach((r) => Object.assign(r, patch));
        return Promise.resolve({ data: hit, error: null }).then(res);
      },
    };
    return q;
  };
  return { from } as never;
}

const NOW = new Date("2027-01-10T00:00:00+09:00");
const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/dragon" });
const STORE_NAMES = ["札幌店", "仙台店", "新宿店", "名古屋店", "大阪店", "神戸店", "広島店", "福岡店", "那覇店"];
const stores: StoreEntry[] = STORE_NAMES.map((name, n) => ({ id: `s${n}`, chainId: "c1", name, prefecture: "" }));
const itemOf = (store: string): ValidItem => {
  const v = validateItem({ source_url: "https://shop.example.invalid/dragon", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed", fields: { chain: obs("合成ドラゴンスター"), store: obs(store), product: obs("合成商品"), deadline: obs("2026-12-20 23:59"), apply_method: obs("web") } });
  if (!v.ok) throw new Error(v.reason);
  return v.item;
};

function setup() {
  const tables: Record<string, Row[]> = { collection_candidates: [], lotteries: [] };
  const ctx = new RouteContext(fakeDb(tables), "hh", NOW, {});
  (ctx as unknown as { mastersOf: unknown }).mastersOf = async (kind: string) => (kind === "chain" ? [{ id: "c1", name: "合成ドラゴンスター", archived: false, provisional: false, aliases: [] }] : [{ id: "p1", name: "合成商品", archived: false, provisional: false, aliases: [] }]);
  (ctx as unknown as { storesOf: unknown }).storesOf = async () => stores;
  return { tables, ctx };
}

describe("同一URL・店舗別の旧い保留提案（合成データ）", () => {
  it("店舗ごとに登録済みの抽選と一致する提案は、候補が他店の記録を持っていても保留にせず、その店舗の抽選で完了扱いにする", async () => {
    const { tables, ctx } = setup();
    // 登録済み: 9店それぞれの抽選。候補は最初の店舗の抽選（L0）に紐付き、他店の記録を持つ
    for (const [n, name] of STORE_NAMES.entries()) {
      const i = itemOf(name);
      const key = autoDedupeKey(buildInput(i, await resolveMasters(ctx, i), NOW));
      expect(key).toBeTruthy();
      tables.lotteries.push({ id: `L${n}`, household_id: "hh", auto_dedupe_key: key });
    }
    tables.collection_candidates.push({ id: "K1", household_id: "hh", lottery_id: "L0", status: "auto_registered", draft: { museAuto: { other: { action: "registered", lotteryId: "L0", reasons: [] } } } });

    for (const [n, name] of STORE_NAMES.entries()) {
      const i = itemOf(name);
      expect(await findRegisteredLottery(ctx, i)).toBe(`L${n}`);
      const a = assessItem(i, "url_from_item", NOW);
      expect(await routeItem(ctx, i, a, { candidateId: "K1", key: `k${n}`, proposalId: `P${n}`, version: 1 })).toBe("skipped");
      const recs = (tables.collection_candidates[0].draft as { museAuto: Record<string, { action: string; lotteryId: string; reasons: string[] }> }).museAuto;
      expect(recs[`k${n}`]).toMatchObject({ action: "duplicate_skipped", lotteryId: `L${n}` });
      expect(recs[`k${n}`].reasons).toContain("already_registered_match");
    }
  });

  it("登録済みの抽選と一致しない店舗は保留のまま残す", async () => {
    const { tables, ctx } = setup();
    tables.collection_candidates.push({ id: "K1", household_id: "hh", lottery_id: "L0", status: "auto_registered", draft: { museAuto: { other: { action: "registered", lotteryId: "L0", reasons: [] } } } });
    const i = itemOf("札幌店");
    expect(await routeItem(ctx, i, assessItem(i, "url_from_item", NOW), { candidateId: "K1", key: "k0", proposalId: "P0", version: 1 })).not.toBe("skipped");
  });

  it("応募状況は、他店の記録がある候補の lottery_id へは付けず（pending）、一致した店舗の抽選へ向ける", async () => {
    const { tables, ctx } = setup();
    tables.collection_candidates.push({ id: "K1", household_id: "hh", lottery_id: "L0", status: "auto_registered", reasons: [], draft: { museAuto: { other: { action: "registered", lotteryId: "L0", reasons: [] } } } });
    const i = { ...itemOf("仙台店"), applications: [{ applicant: "はとむぎ", status: "applied" as const, appliedAt: null }] };
    const out = await applyForItem(ctx, i, { candidateId: "K1", key: "k1", proposalId: "P1", version: 1 });
    expect(out?.pending).toBe(true); // 記録が無い間は誤った抽選（L0）へ書かない
  });
});
