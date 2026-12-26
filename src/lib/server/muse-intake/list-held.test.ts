import { describe, expect, it } from "vitest";
import { listMuseHeld, MUSE_MODEL_ID } from "./resolve";

type Row = Record<string, unknown>;
/** 一覧取得が使う最小限の問い合わせだけを再現する合成DB（eq / is / in / order / limit） */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const preds: ((r: Row) => boolean)[] = [];
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { preds.push((r) => r[k] === v); return q; },
      is: (k: string, v: unknown) => { preds.push((r) => (r[k] ?? null) === v); return q; },
      in: (k: string, vs: unknown[]) => { preds.push((r) => vs.includes(r[k])); return q; },
      order: () => q,
      limit: () => q,
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: (tables[name] ?? []).filter((r) => preds.every((p) => p(r))), error: null }).then(res),
    };
    return q;
  };
  return { from } as never;
}

const STORES = ["札幌", "仙台", "新宿", "池袋", "名古屋", "梅田", "難波", "広島", "福岡"];
const prop = (i: number, candidateId: string, extra: Row = {}): Row => ({
  id: `P${i}`, candidate_id: candidateId, proposal_key: `k${i}`, version: 1, decision: "register", verified: false,
  held_reasons: ["deadline_passed"], item_label: `ドラゴンスター ${STORES[i]}`, judged_at: `2026-12-26T0${i}:00:00Z`,
  household_id: "hh", model_id: MUSE_MODEL_ID, superseded_at: null,
  f_store: { value: STORES[i] }, ...extra,
});

describe("Muse保留一覧: 登録済みの抽選に紐付いた旧い保留提案を出さない（合成データ）", () => {
  it("同一URL・店舗別の9件が1候補に集まり、1店が登録済みなら、記録の無い提案・締切超過の保留記録は全て除外される（再送不要）", async () => {
    const proposals = STORES.map((_, i) => prop(i, "K1"));
    const museAuto: Record<string, Row> = {
      k0: { action: "registered", lotteryId: "L0", reasons: [] },
      k1: { action: "held", reasons: ["deadline_passed"] },
      k2: { action: "provisional", reasons: ["deadline_passed"] },
    };
    const db = fakeDb({ registration_proposals: proposals, collection_candidates: [{ id: "K1", household_id: "hh", lottery_id: "L0", muse_auto: museAuto }] });
    expect(await listMuseHeld(db, "hh")).toEqual([]);
  });

  it("登録済みに紐付かない候補の保留は従来どおり残る（登録済みの除外だけが対象）", async () => {
    const db = fakeDb({
      registration_proposals: [prop(0, "K1"), prop(1, "K2")],
      collection_candidates: [
        { id: "K1", household_id: "hh", lottery_id: "L0", muse_auto: null },
        { id: "K2", household_id: "hh", lottery_id: null, muse_auto: { k1: { action: "held", reasons: ["deadline_passed"] } } },
      ],
    });
    const rows = await listMuseHeld(db, "hh");
    expect(rows.map((r) => r.proposalId)).toEqual(["P1"]);
  });

  it("マスター解決の曖昧さ（srv_*）による仮登録は、別の確認が要るため残す", async () => {
    const db = fakeDb({
      registration_proposals: [prop(0, "K1"), prop(1, "K1")],
      collection_candidates: [{ id: "K1", household_id: "hh", lottery_id: "L0", muse_auto: { k0: { action: "registered", lotteryId: "L0", reasons: [] }, k1: { action: "provisional", reasons: ["srv_ambiguous_product"] } } }],
    });
    expect((await listMuseHeld(db, "hh")).map((r) => r.proposalId)).toEqual(["P1"]);
  });

  it("件数（候補画面のカード数・バッジ）は同じ関数の戻り値の長さで一致する", async () => {
    const db = fakeDb({
      registration_proposals: STORES.map((_, i) => prop(i, i < 8 ? "K1" : "K2")),
      collection_candidates: [
        { id: "K1", household_id: "hh", lottery_id: "L0", muse_auto: null },
        { id: "K2", household_id: "hh", lottery_id: null, muse_auto: null },
      ],
    });
    expect(await listMuseHeld(db, "hh")).toHaveLength(1);
  });
});
