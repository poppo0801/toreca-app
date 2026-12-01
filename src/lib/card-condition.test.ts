import { describe, expect, it } from "vitest";
import { conditionOptions, initialCondition, isAllowedCondition, normalizeGrade } from "@/lib/card-condition";
import { valuationGrade } from "@/lib/condition-value";

describe("コレクションの状態（S・A・B・C・D。2026-12 に151図鑑・相場調査メモと統一）", () => {
  it("表記ゆれ（全角・小文字・空白）だけ5段階へ変換する", () => {
    expect(normalizeGrade("B")).toBe("B");
    expect(normalizeGrade("b")).toBe("B");
    expect(normalizeGrade("Ｓ")).toBe("S");
    expect(normalizeGrade(" d ")).toBe("D");
  });
  it("美品・PSA10・旧 A+/B+ など対応づけられない値は変換しない（推測しない）", () => {
    for (const v of ["美品", "PSA10", "傷あり", "A+", "B+", "E", ""]) expect(normalizeGrade(v)).toBeNull();
    expect(initialCondition("美品")).toBe("美品");
    expect(initialCondition("b")).toBe("B");
  });
  it("選択肢は未選択＋S・A・B・C・D。旧表記が残っていればその値も選べる", () => {
    expect(conditionOptions("").map((o) => o.value)).toEqual(["", "S", "A", "B", "C", "D"]);
    expect(conditionOptions("B").map((o) => o.value)).toEqual(["", "S", "A", "B", "C", "D"]);
    const legacy = conditionOptions("美品");
    expect(legacy.at(-1)).toMatchObject({ value: "美品" });
    expect(legacy).toHaveLength(7);
  });
  it("保存できるのは5段階・未選択・現在の旧表記のままの値だけ（自由入力は不可）", () => {
    expect(isAllowedCondition("")).toBe(true);
    expect(isAllowedCondition("S")).toBe(true);
    expect(isAllowedCondition("D")).toBe(true);
    expect(isAllowedCondition("A+")).toBe(false);
    expect(isAllowedCondition("美品")).toBe(false);
    expect(isAllowedCondition("美品", "美品")).toBe(true);
    expect(isAllowedCondition("新しい自由入力", "美品")).toBe(false);
  });
  it("相場評価の3区分は、移行の前と同じ区分になる（旧 A+/A→A、B+/B→B、C→C ＝ 新 S/A→A、B/C→B、D→C）", () => {
    const old2new: Record<string, string> = { "A+": "S", A: "A", "B+": "B", B: "C", C: "D" };
    const oldBand: Record<string, string> = { "A+": "A", A: "A", "B+": "B", B: "B", C: "C" };
    for (const [o, n] of Object.entries(old2new)) expect(valuationGrade(n)).toBe(oldBand[o]);
    expect(valuationGrade("美品")).toBeNull();
  });
});
