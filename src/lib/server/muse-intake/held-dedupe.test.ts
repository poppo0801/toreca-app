import { describe, expect, it } from "vitest";
import type { Db } from "@/lib/server/lottery-service";
import { dropRegisteredMatches, type MuseHeldRow } from "./resolve";

const NOW = new Date("2027-01-10T00:00:00+09:00");
const f = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://shop.example.invalid/n" });
const STORES = ["札幌店", "仙台店", "京都店"];

// 同一URL・店舗別案件（1候補に3店舗の提案）。うち2店舗は登録済みの抽選がある（候補の lottery_id は1件しか指さない）
const props = STORES.map((s, i) => ({
  id: `p${i}`, candidate_id: "cand1", proposal_key: `k${i}`, version: 1, decision: "register", verified: true, held_reasons: ["deadline_passed"], item_label: `合成商品 ${s}`, judged_at: "2027-01-09T00:00:00Z",
  source_urls: ["https://shop.example.invalid/n"], unknowns: [], apply_unit: "one_form_one", apply_unit_basis: "observed", item_no: i, post_id: null, end_reason: null, fetched_at: null, superseded_at: null, model_id: "muse",
  fields: { chain: f("合成ストア"), store: f(`合成ストア${s}`), product: f("合成商品"), deadline: f("2026-12-20") },
}));
const rows: MuseHeldRow[] = props.map((p) => ({ proposalId: p.id, candidateId: "cand1", key: p.proposal_key, version: 1, decision: "register", verified: true, heldReasons: [], itemLabel: p.item_label, judgedAt: p.judged_at, brief: { chain: null, store: null, product: null, applyStart: null, deadline: null, resultAt: null }, lotteryId: "lot0", doneAction: null }));

function fakeDb(registeredStores: string[]): Db {
  const chains = [{ id: "c1", name: "合成ストア", archived_at: null, is_provisional: false }];
  const products = [{ id: "pr1", official_name: "合成商品", archived_at: null, is_provisional: false }];
  const stores = STORES.map((s, i) => ({ id: `s${i}`, chain_id: "c1", name: s, prefecture: "" }));
  const lotKeys = registeredStores.map((s) => ({ auto_dedupe_key: `c1|s${STORES.indexOf(s)}|pr1|2026-12-20` }));
  return {
    from: (table: string) => {
      const data = table === "registration_proposals" ? props : table === "chains" ? chains : table === "products" ? products : table === "stores" ? stores : table === "lotteries" ? lotKeys : [];
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "in", "order", "limit"]) q[m] = () => q;
      q.range = () => Promise.resolve({ data, error: null });
      q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(res);
      return q;
    },
  } as unknown as Db;
}

describe("候補画面: 登録済みの抽選と一致する保留提案の除外（ドラゴンスター9店相当・合成データ）", () => {
  it("登録済みの店舗の提案だけを除き、件数は残ったカード数と一致する", async () => {
    const out = await dropRegisteredMatches(fakeDb(["札幌店", "京都店"]), "h", rows, NOW);
    expect(out.map((r) => r.proposalId)).toEqual(["p1"]);
  });
  it("全店舗が登録済みなら保留カードは残らない（再送・承認なしで消える）", async () => {
    expect(await dropRegisteredMatches(fakeDb(STORES), "h", rows, NOW)).toEqual([]);
  });
  it("登録済みの抽選が無ければ全て残す（隠さない）", async () => {
    expect((await dropRegisteredMatches(fakeDb([]), "h", rows, NOW)).length).toBe(3);
  });
});
