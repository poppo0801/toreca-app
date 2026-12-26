# Muse取込: 登録済み一致の保留提案が候補画面に残る問題（Issue #247）

## 原因（コード調査。実データ・本番は未確認）
ドラゴンスター9店のように同一URL・店舗別の案件は、1つの候補（collection_candidates）を9提案が共有する。
候補の `lottery_id` は最初に登録された店舗の抽選だけを指し、`draft.museAuto` には他店の記録が入る。
- `routeItem` / `listMuseHeld` の「登録済みなら除外」は「候補に lottery_id があり museAuto が空」のときだけ働くため、他店の記録がある候補では効かず、応募締切超過の保留として残った。
- `applyForItem` は記録の無い提案に候補の `lottery_id`（別店舗の抽選）を使うため、9店の応募状況が1つの抽選へ「unchanged」として向き、店舗別の応募記録が各店の抽選に付かなかった（応募済みタブに出ない原因と推定。実データ未確認）。

## 変更
- `register.ts`: `findRegisteredLottery`（提案自身の auto_dedupe_key で登録済みの抽選を照合）を追加。`routeItem` は一致時に店舗の抽選IDで `duplicate_skipped / already_registered_match` を記録し完了扱い。
- `resolve.ts`: `listMuseHeld` が、同じ照合で一致する既存の保留分を表示から除外（再送・承認不要）。画面と件数（count-action）は同じ関数なので一致する。
- `applications.ts`: 他店の記録がある候補では候補の `lottery_id` へ応募を付けない（誤紐付け防止）。
- テスト `route-store-shared.test.ts`: 合成の9店で、各店が自店の抽選に一致して完了扱いになること、不一致は保留のまま、応募が誤った抽選へ向かないこと。

## 確認
vitest（muse-intake 49件）・tsc・eslint 通過。DB変更なし。本番適用・デプロイなし。

## 未確認・次の対応
- 実機の画面（候補の保留カード消去・件数一致）は未確認。
- 応募済みタブへの9店表示は、デプロイ後にMuseから再送して応募記録が各店の抽選に付くことの確認が必要（本番での再送はユーザー承認のうえ）。
- `listMuseHeld` の除外はテストで直接は検証していない（照合は `findRegisteredLottery` のテストで担保）。
