import { describe, expect, it, vi } from "vitest";
import { inputHashOf } from "./validate";
import { validateFull } from "./test-fixtures";

const setApplied = vi.fn();
vi.mock("@/lib/server/lottery-service", () => ({ setApplied: (...a: unknown[]) => setApplied(...a) }));

import { applyApplications, applyForItem } from "./applications";
import { RouteContext } from "./register";

type Row = Record<string, unknown>;
/** 合成データ用の最小のインメモリ DB（select/eq/is/limit/maybeSingle/update のみ） */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const filters: [string, unknown][] = [];
    let patch: Row | null = null;
    const rows = () => (tables[name] ??= []).filter((r) => filters.every(([k, v]) => (typeof v === "function" ? (v as (x: unknown) => boolean)(r[k]) : r[k] === v)));
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      is: () => q,
      in: (k: string, vs: unknown[]) => { filters.push([k, (x: unknown) => vs.includes(x)]); return q; },
      limit: () => q,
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

const HH = "hh1";
const world = () => ({
  lotteries: [{ id: "L1", household_id: HH, chain_id: "C1", multi_mode: "single", archived_at: null }],
  profiles: [{ id: "P1", household_id: HH, label: "はとむぎ", active: true }, { id: "P2", household_id: HH, label: "たろう", active: true }],
  service_accounts: [{ id: "A1", household_id: HH, chain_id: "C1", managed_by_profile_id: "P1", active: true }],
  applications: [] as Row[],
  collection_candidates: [{ id: "K1", household_id: HH, lottery_id: "L1", status: "auto_registered", draft: { museAuto: { "k": { action: "registered", lotteryId: "L1", reasons: [] } } }, reasons: [] }],
});
const ctx = (tables: ReturnType<typeof world>, on = true) => {
  const db = fakeDb(tables as never);
  const c = new RouteContext(db, HH, new Date("2027-01-10T00:00:00+09:00"), {});
  c.autoGate = async () => ({ on, reason: null });
  return c;
};
// 書き込み（setApplied）を、合成の応募記録の追加として模す
const mockInsert = (tables: ReturnType<typeof world>) =>
  setApplied.mockImplementation(async (_d: unknown, _h: string, lotteryId: string, accountId: string) => {
    tables.applications.push({ lottery_id: lotteryId, service_account_id: accountId, state: "applied", result_status: "pending", household_id: HH });
    return { ok: true, value: undefined };
  });

describe("Muse取込: 応募状況の反映（合成データ）", () => {
  it("検証: 任意項目・状態は applied/won/lost・重複応募者と purchased は拒否・未指定の入力ハッシュは従来と同じ", () => {
    const base = { source_url: "https://shop.example.invalid/a", decision: "none", fields: {} };
    const ok = (a: unknown) => validateFull({ ...base, applications: a });
    expect(ok([{ applicant: "はとむぎ", status: "applied", applied_at: "2027-01-05T10:30" }]).ok).toBe(true);
    for (const bad of [[{ applicant: "はとむぎ", status: "purchased" }], [{ applicant: "a", status: "won" }, { applicant: "a", status: "lost" }], [{ applicant: "", status: "won" }], [{ applicant: "a", status: "won", x: 1 }], [{ applicant: "a", status: "won", applied_at: "昨日" }], "x"]) {
      expect(ok(bad)).toEqual({ ok: false, reason: "invalid_applications" });
    }
    const a = validateFull(base), b = validateFull({ ...base, applications: [] });
    if (!a.ok || !b.ok) throw new Error("x");
    expect(inputHashOf(a.item)).toBe(inputHashOf(b.item));
  });

  it("新規: 応募済みを1件記録し、再送では重複せず変更なし", async () => {
    const w = world();
    mockInsert(w);
    setApplied.mockClear();
    const c = ctx(w);
    const r1 = await applyApplications(c, "L1", [{ applicant: "はとむぎ", status: "applied", appliedAt: "2027-01-05T10:30" }]);
    expect(r1).toMatchObject({ applied: 1, unchanged: 0, conflict: 0 });
    expect(setApplied).toHaveBeenCalledWith(expect.anything(), HH, "L1", "A1", true, null, null, { backfill: true, appliedAt: "2027-01-05T10:30" });
    const r2 = await applyApplications(c, "L1", [{ applicant: "はとむぎ", status: "applied", appliedAt: null }]);
    expect(r2).toMatchObject({ applied: 0, unchanged: 1, conflict: 0 });
    expect(setApplied).toHaveBeenCalledTimes(1);
    expect(w.applications).toHaveLength(1);
  });

  it("当選・落選は応募済みに加えて当落を記録する", async () => {
    const w = world();
    mockInsert(w);
    const r = await applyApplications(ctx(w), "L1", [{ applicant: "はとむぎ", status: "won", appliedAt: null }]);
    expect(r.applied).toBe(1);
    expect(w.applications[0]).toMatchObject({ result_status: "won" });
    expect(w.applications[0].result_confirmed_at).toBeTruthy();
  });

  it("同じユーザーの応募が別の応募アカウントに既にあるときは、二重に作らない（再送でも増えない）", async () => {
    const w = world();
    w.service_accounts.push({ id: "A0", household_id: HH, chain_id: "C0", managed_by_profile_id: "P1", active: false });
    w.applications.push({ id: "X", lottery_id: "L1", service_account_id: "A0", state: "applied", result_status: "pending", household_id: HH });
    mockInsert(w);
    setApplied.mockClear();
    const apps = [{ applicant: "はとむぎ", status: "applied" as const, appliedAt: null }];
    for (let n = 0; n < 2; n++) {
      const out = await applyApplications(ctx(w), "L1", apps);
      expect(out).toMatchObject({ applied: 0, unchanged: 1, conflict: 0 });
    }
    expect(setApplied).not.toHaveBeenCalled();
    expect(w.applications).toHaveLength(1);
  });

  it("既存の応募記録と食い違う場合は上書きせず理由を返す", async () => {
    const w = world();
    w.applications.push({ lottery_id: "L1", service_account_id: "A1", state: "applied", result_status: "lost", household_id: HH });
    setApplied.mockClear();
    const r = await applyApplications(ctx(w), "L1", [{ applicant: "はとむぎ", status: "won", appliedAt: null }]);
    expect(r).toMatchObject({ applied: 0, conflict: 1, conflicts: ["srv_app_conflict:はとむぎ"] });
    expect(w.applications[0].result_status).toBe("lost");
    expect(setApplied).not.toHaveBeenCalled();
  });

  it("応募者不明・応募アカウント無しは推測せず反映しない", async () => {
    const w = world();
    setApplied.mockClear();
    const r = await applyApplications(ctx(w), "L1", [{ applicant: "不明な人", status: "applied", appliedAt: null }, { applicant: "たろう", status: "applied", appliedAt: null }]);
    expect(r.conflicts).toEqual(["srv_app_applicant_unknown:不明な人", "srv_app_account_missing:たろう"]);
    expect(setApplied).not.toHaveBeenCalled();
  });

  it("登録済み抽選への後付け: 候補から抽選を特定し、食い違いは候補の理由に残す。スイッチOFF・抽選未確定は書かない", async () => {
    const w = world();
    mockInsert(w);
    const item = validateFull({ source_url: "https://shop.example.invalid/a", decision: "register", fields: {}, applications: [{ applicant: "はとむぎ", status: "applied" }] });
    if (!item.ok) throw new Error(item.reason);
    const ref = { candidateId: "K1", key: "k", proposalId: "pp", version: 2 };
    expect(await applyForItem(ctx(w, false), item.item, ref)).toMatchObject({ pending: true, applied: 0 });
    expect(w.applications).toHaveLength(0);
    expect(await applyForItem(ctx(w), item.item, ref)).toMatchObject({ applied: 1, pending: false });
    w.applications[0].result_status = "lost";
    expect(await applyForItem(ctx(w), item.item, ref)).toMatchObject({ conflict: 1 });
    const cand = w.collection_candidates[0] as Row;
    expect((cand.reasons as string[])[0]).toContain("応募状況を反映できませんでした");
    expect(JSON.stringify(cand.draft)).toContain("museApplications");
    // 抽選が無い候補は pending（登録後の再送で反映）
    w.collection_candidates[0] = { ...cand, lottery_id: null, draft: { museAuto: {} } } as never;
    expect(await applyForItem(ctx(w), item.item, ref)).toMatchObject({ pending: true });
    // 応募状況の指定が無ければ何もしない
    const none = validateFull({ source_url: "https://shop.example.invalid/a", decision: "none", fields: {} });
    if (!none.ok) throw new Error("x");
    expect(await applyForItem(ctx(w), none.item, ref)).toBeNull();
  });
});
