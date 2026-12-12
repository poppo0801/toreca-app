import { describe, expect, it, vi } from "vitest";
import { groupAutoLotteries } from "@/lib/server/proposals/apply-update";
import { decideGroupProposal, groupLotteries, type Db } from "@/lib/server/lottery-service";

const aId = "88888888-8888-4888-8888-888888888001";
const bId = "88888888-8888-4888-8888-888888888002";
const gId = "99999999-9999-4999-9999-999999999001";

const first = {
  id: aId, chain_id: "chain", store_id: "myodani", apply_start_precision: "date_time",
  apply_start_at: "2026-12-07T01:00:00Z", apply_deadline_precision: "date_time", apply_deadline_at: "2026-12-11T13:00:00Z",
  limit_basis: "person", limit_max_count: 1, multi_mode: "single", apply_method: "web", receive_method: "store",
};
const second = { ...first, id: bId, store_id: "katsuragawa" };
const different = { ...second, apply_deadline_at: "2026-12-13T12:00:00Z" };

function stub(selected: (typeof first)[], existing: (typeof first)[] = []) {
  const rpc = vi.fn(async (name: string) => ({ data: name === "group_lotteries_tx" ? gId : { ok: true, status: "approved", groupId: gId }, error: null }));
  const accessedHouseholds = vi.fn();
  const mutate = vi.fn();
  const from = vi.fn((table: string) => ({
    insert: mutate,
    update: mutate,
    select: () => {
      const query = {
        in: (_column: string, ids: string[]) => table === "lotteries"
          ? Object.assign(Promise.resolve({ data: selected, error: null }), { is: async () => ({ data: selected, error: null }) })
          : Promise.resolve({
              data: ids.map((id) => ({ id, lottery_id: id, product_id: "30th", quantity: 1, unit: "box", created_at: "2026-12-01" })),
              error: null,
            }),
        eq: (field: string, value: string) => {
          if (field === "household_id") accessedHouseholds(value);
          return query;
        },
        is: () => ({ limit: async () => ({ data: existing, error: null }) }),
        maybeSingle: async () => ({ data: { status: "pending", kind: "new_group", subject_lottery_id: aId, lottery_ids: [bId], target_group_id: null }, error: null }),
      };
      return query;
    },
  }));
  return { rpc, mutate, accessedHouseholds, db: { from, rpc } as unknown as Db };
}

describe("グループ保存前の再確認", () => {
  it("同一日程・条件なら既存のRPCで保存する", async () => {
    const { db, rpc } = stub([first, second]);
    expect(await groupLotteries(db, [aId, bId], {}, null)).toEqual({ ok: true, value: { groupId: gId } });
    expect(rpc).toHaveBeenCalledOnce();
  });
  it("利用者の選択後に締切が変わったら保存しない", async () => {
    const { db, rpc } = stub([first, different]);
    expect(await groupLotteries(db, [aId, bId], {}, null)).toMatchObject({ ok: false, error: expect.stringContaining("条件が一致") });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("追加先の店舗の日程まで照合する", async () => {
    const { db, rpc } = stub([different], [first]);
    expect(await groupLotteries(db, [bId], { groupId: gId }, null)).toMatchObject({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("AIの提案を受け入れる直前の再確認", () => {
  it("締切が異なる提案を承認しても、グループ保存は呼ばない", async () => {
    const { db, rpc } = stub([first, different]);
    expect(await decideGroupProposal(db, gId, "approve", null, null)).toMatchObject({ ok: false, error: expect.stringContaining("条件が一致") });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("条件・締切が一致する提案は既存の承認RPCへ進む", async () => {
    const { db, rpc } = stub([first, second]);
    expect(await decideGroupProposal(db, gId, "approve", null, null)).toMatchObject({ ok: true, value: { groupId: gId } });
    expect(rpc).toHaveBeenCalledOnce();
  });
  it("収集による自動グループでも日程が違えば書き込まない", async () => {
    const { db, mutate, accessedHouseholds } = stub([first, different]);
    expect(await groupAutoLotteries(db, "household-1", [aId, bId], {})).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(accessedHouseholds).toHaveBeenCalledWith("household-1");
  });
});
