# Muse取込: 応募状況の反映（Issue #241 追加依頼3）

## 変更点
- 取込提案に任意項目 `applications`（最大10件）を追加: `{ applicant, status, applied_at? }`。
  - `applicant`: プロフィールの表示名（label）。`status`: `applied`（応募済み）/`won`（当選）/`lost`（落選）。`applied_at`: JSTの `YYYY-MM-DDTHH:mm`（不明なら省略。現在時刻で補わない）。
  - 応募状況の無い提案の入力ハッシュは従来と同じ（再送で版が増えない）。
- `src/lib/server/muse-intake/applications.ts`（新規）: 登録済み抽選（Muse自動本登録・重複スキップ・他経路で登録済みの候補）へ、既存の `setApplied`（applications 表）で反映。
  - 応募者 → プロフィール → その系列の有効な応募アカウント（1つに決まるときだけ）。曖昧・未登録は書かず理由を残す。
  - 既存の応募記録: 同じ内容なら変更なし（再送で重複しない）。食い違うときは上書きせず、候補の `reasons` と `draft.museApplications[proposal_key]` に理由コードを記録。
  - 応募状況だけの再送（登録済み抽選への後付け）も同じ経路（候補→抽選を特定）。抽選が未確定（保留・仮登録）なら `pending`、登録後の再送で反映。
  - 自動本登録スイッチがOFFのときは書かない。
- 受付結果の要約に `applications: { applied, unchanged, conflict, pending }` を追加。
- テスト: `applications.test.ts`（合成データ・インメモリDB。本番DB非接触）。

## 未対応・判断待ち
- **購入済み**: 購入記録（金額・数量）を伴うため対象外（`invalid_applications` で拒否）。必要なら別途設計。
- 複数商品の抽選（multi_mode≠single）は商品ごとの当落が必要なため反映せず理由を残す。
- 人の承認（I5）経路は保存済み提案から再構成するため、応募状況は渡らない（Muse再送で反映）。
- 応募状況は提案テーブル（改変禁止の guard 付き）には保存していない。

## DB変更
なし（マイグレーションなし）。本番適用・デプロイなし。

## 確認
tsc / eslint / vitest（src/lib/server）通過。build・実機は未確認。
