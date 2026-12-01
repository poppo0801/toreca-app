/**
 * カードの状態（コレクション）。5段階の選択式: S・A・B・C・D（良い順）。自由入力は廃止。
 * 2026-12: 151図鑑・相場調査メモの状態ランク（S/A/B/C/D）と統一した。既存の記録は DB の移行（20270109000128）で
 *   151図鑑の移行と同じ対応 A+→S／A→A／B+→B／B→C／C→D に変換済み（5段階・順序は維持）。
 * 対応づけられない旧表記（「美品」「PSA10」など）は書き換えず「旧表記」として残し、利用者が選び直せるようにする。
 * 状態から相場を機械的に決めない（状態別の価格は、状態を記録した相場として別に扱う）。カードのレアリティとは別の項目。
 */
export const CONDITION_GRADES = ["S", "A", "B", "C", "D"] as const;
export type ConditionGrade = (typeof CONDITION_GRADES)[number];

export const isGrade = (v: string): v is ConditionGrade => (CONDITION_GRADES as readonly string[]).includes(v);

/** 表記ゆれ（全角・小文字・空白）を5段階へ。対応づけられなければ null（推測しない。旧 A+/B+ も変換しない＝移行で変換済み） */
export function normalizeGrade(raw: string): ConditionGrade | null {
  const s = raw.normalize("NFKC").trim().toUpperCase().replace(/\s+/g, "");
  return isGrade(s) ? s : null;
}

/** 保存してよい値か: 5段階・未選択（空）、または「いま保存されている旧表記のまま」 */
export function isAllowedCondition(next: string, existing?: string | null): boolean {
  return next === "" || isGrade(next) || (existing !== undefined && existing !== null && next === existing);
}

/** 選択肢。旧表記が残っているときは、その値も選べる（選び直すまで消さない） */
export function conditionOptions(current: string): { value: string; label: string }[] {
  const opts = [{ value: "", label: "未選択" }, ...CONDITION_GRADES.map((g) => ({ value: g, label: g }))];
  const g = normalizeGrade(current);
  if (current && !g) opts.push({ value: current, label: `旧表記「${current}」（選び直してください）` });
  return opts;
}

/** 画面の初期値: 表記ゆれは5段階へ、対応づけられない旧表記はそのまま */
export const initialCondition = (current: string): string => normalizeGrade(current) ?? current;

/** 入力エラーの文言 */
export const CONDITION_ERROR = "状態は S・A・B・C・D から選んでください";
