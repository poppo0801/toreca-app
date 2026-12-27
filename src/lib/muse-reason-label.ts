/** Muse取込の保留理由コード（srv_… 等）を、利用者向けの日本語にする。未知のコードは内部コードを出さず「確認が必要な項目があります」 */
const FIELD: Record<string, string> = {
  product: "商品", store: "店舗", chain: "系列", deadline: "応募締切", apply_start: "応募開始", result_at: "当選発表日", purchase_end: "購入期限",
  apply_method: "応募方法", quantity: "口数", conditions: "応募条件", apply_unit: "応募単位", target_stores: "対象店舗",
  receive_method: "受取方法", per_person_limit: "1人あたりの上限",
};
const fieldLabel = (k: string): string => FIELD[k] ?? "一部の項目";

const FIXED: Record<string, string> = {
  srv_deadline_past: "応募締切を過ぎています",
  srv_deadline_unparseable: "応募締切を読み取れません",
  srv_apply_start_unparseable: "応募開始日を読み取れません",
  srv_deadline_before_start: "応募締切が応募開始より前です",
  srv_region_unconfirmed: "対象地域を確認できていません",
  srv_x_only_source: "公式ページの確認が取れていません（X投稿のみ）",
  srv_no_primary_source: "公式ページの確認が取れていません",
  srv_url_missing: "根拠のURLがありません",
  srv_multi_product: "複数の商品が含まれています",
  srv_app_lottery_archived: "抽選が取り消し済みです",
  already_registered_match: "登録済みの抽選と一致しています",
  human_approved: "人が承認しました",
  human_edited: "人が修正しました",
  sufficiency_passed: "必要な情報がそろっています",
  primary_source_confirmed: "公式の根拠を確認済みです",
  dedupe_key_match: "既存の抽選と同じです",
  dedupe_key_conflict: "既存の抽選と同じです",
  switch_db_off: "自動登録が停止中です",
  switch_env_off: "自動登録が停止中です",
  stage_proposals_only: "自動登録が停止中です",
  switch_unreadable: "自動登録が停止中です",
};

export function museReasonLabel(code: string): string {
  if (FIXED[code]) return FIXED[code];
  const m = /^srv_(missing|not_observed|unknown|unreadable):(.+)$/.exec(code);
  if (m && m[1] === "unreadable") return `${fieldLabel(m[2])}を読み取れていません（取得・確認できない）`;
  if (m) return m[1] === "missing" ? `${fieldLabel(m[2])}が未確認です` : m[1] === "not_observed" ? `${fieldLabel(m[2])}が推測のため確認が必要です` : "確認できていない項目があります";
  if (code.startsWith("srv_master_ambiguous")) return code.endsWith("product") ? "商品を登録済みの商品と特定できません" : "系列・店舗を登録済みのマスターと特定できません";
  if (code.startsWith("srv_app_")) return "応募状況を反映できませんでした";
  if (code.startsWith("srv_")) return "確認が必要な項目があります";
  // Museが申告した理由は日本語の文のことがある。英数字の内部コード（スネークケース）だけは出さない
  return /^[a-z0-9_:.\-]+$/i.test(code) ? "確認が必要な項目があります" : code;
}

/** 重複を除いて日本語の理由にする */
export const museReasonLabels = (codes: string[]): string[] => [...new Set(codes.map(museReasonLabel))];
