import { describe, expect, it } from "vitest";
import { routeItem, RouteContext } from "./register";
import { assessItem } from "./sufficiency";
import { validateFull } from "./test-fixtures";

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

describe("登録済みの抽選と一致した提案（合成データ）", () => {
  const NOW = new Date("2027-01-10T00:00:00+09:00");
  // 根拠が不足している（保留になる）提案
  const v = validateFull({ source_url: "https://x.com/a/status/1", decision: "register", fields: {} });
  if (!v.ok) throw new Error(v.reason);
  const ref = { candidateId: "K1", key: "k1", proposalId: "P1", version: 1 };

  it("候補が登録済みの抽選に紐付いていれば、保留にせず完了扱い（duplicate_skipped）で記録する", async () => {
    const tables = { collection_candidates: [{ id: "K1", household_id: "hh", lottery_id: "L1", status: "pending", draft: {} }] };
    const ctx = new RouteContext(fakeDb(tables), "hh", NOW, {});
    const a = assessItem(v.item, "url_from_item", NOW);
    expect(a.verified).toBe(false);
    expect(await routeItem(ctx, v.item, a, ref)).toBe("skipped");
    const rec = (tables.collection_candidates[0].draft as { museAuto: Record<string, { action: string; lotteryId: string }> }).museAuto.k1;
    expect(rec.action).toBe("duplicate_skipped");
    expect(rec.lotteryId).toBe("L1");
    // 再送しても同じ（既に記録済み）
    expect(await routeItem(ctx, v.item, a, ref)).toBe("skipped");
  });

  it("登録済みと一致したとき、未確認の発表日・購入期間だけを既存抽選へ補完する（既存値は上書きしない）", async () => {
    const obs = (value: string) => ({ value, basis: "observed", quote: "合成の引用", evidence_url: "https://x.com/a/status/1" });
    const fv = validateFull({ source_url: "https://x.com/a/status/1", decision: "register", fields: { result_at: obs("2026-12-25"), purchase_start: obs("2026-12-27"), purchase_end: obs("2026-12-29"), deadline: obs("2026-12-20") } });
    if (!fv.ok) throw new Error(fv.reason);
    const tables = {
      collection_candidates: [{ id: "K1", household_id: "hh", lottery_id: "L1", status: "pending", draft: {} }],
      muse_intake_settings: [{ household_id: "hh", auto_register_enabled: true, stage: "auto_register" }],
      lotteries: [{ id: "L1", household_id: "hh", archived_at: null, apply_start_precision: "unknown", apply_deadline_precision: "date_only", apply_deadline_date: "2026-12-19", result_precision: "unknown", procedure_start_precision: "unknown", procedure_deadline_precision: "unknown" }],
    };
    const ctx = new RouteContext(fakeDb(tables), "hh", NOW, {});
    expect(await routeItem(ctx, fv.item, assessItem(fv.item, "url_from_item", NOW), ref)).toBe("skipped");
    const l = tables.lotteries[0] as Record<string, unknown>;
    expect(l.result_precision).toBe("date_only");
    expect(l.result_date).toBe("2026-12-25");
    expect(l.procedure_start_date).toBe("2026-12-27");
    expect(l.procedure_deadline_date).toBe("2026-12-29");
    expect(l.apply_deadline_date).toBe("2026-12-19"); // 既存値は変えない
  });

  it("抽選に紐付いていない候補は従来どおり保留", async () => {
    const tables = { collection_candidates: [{ id: "K1", household_id: "hh", lottery_id: null, status: "pending", draft: {} }] };
    const ctx = new RouteContext(fakeDb(tables), "hh", NOW, {});
    expect(await routeItem(ctx, v.item, assessItem(v.item, "url_from_item", NOW), ref)).toBe("held");
  });
});
