import { describe, expect, it } from "vitest";
import { validateItem } from "./validate";
import { FIELD_KEYS } from "@/lib/judgment/xsource/lottery-fields";
import { RouteContext, fillMissingDates } from "./register";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const filters: [string, unknown][] = [];
    let patch: Row | null = null;
    const rows = () => (tables[name] ??= []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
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
const f = (value: string) => ({ value, basis: "observed", quote: value, evidence: "e", evidence_url: "https://shop.example.invalid/a" });

describe("Muse取込: 登録済み抽選への方法・条件の補完（合成データ）", () => {
  it("未確認・空の項目だけ補完し、値がある項目は上書きしない。再送しても同じ結果", async () => {
    const v = validateItem({ source_url: "https://shop.example.invalid/a", decision: "register", apply_unit: "one_form_one", apply_unit_basis: "observed", fields: { ...Object.fromEntries(FIELD_KEYS.map((k) => [k, { value: null, basis: "unknown", absence: "not_stated" }])), apply_method: f("web"), receive_method: f("store"), result_method: f("メール"), conditions: f("会員のみ") } });
    if (!v.ok) throw new Error("invalid");
    const tables = { lotteries: [{ id: "L1", household_id: "h", archived_at: null, apply_method: "unknown", receive_method: "shipping", announcement_method: "", conditions_text: "", unconfirmed_fields: ["limitBasis", "applyMethod", "receiveMethod"], apply_start_precision: "unknown", apply_deadline_precision: "unknown", result_precision: "unknown", procedure_start_precision: "unknown", procedure_deadline_precision: "unknown" }] };
    const ctx = new RouteContext(fakeDb(tables), "h", new Date(), {});
    ctx.autoGate = async () => ({ on: true, reason: null });
    await fillMissingDates(ctx, "L1", v.item);
    await fillMissingDates(ctx, "L1", v.item);
    expect(tables.lotteries[0]).toMatchObject({ apply_method: "web", receive_method: "shipping", announcement_method: "メール", conditions_text: "会員のみ" });
    expect(tables.lotteries[0].unconfirmed_fields).toEqual(["limitBasis", "receiveMethod"]);
  });
});
