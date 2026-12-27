# Issue #253 P0: 取込提案の全項目申告強制・項目落ち解消（2026-12-27）

## 変更点
- P0-1（`validate.ts`）: decision=register/tentative は LOTTERY_FIELDS 全24キーの申告が必須。キー欠落、値が無いのに basis=unknown でない、basis=unknown なのに absence が無い申告は `invalid_fields`。exclude/none は対象外。
- P0-2（`sufficiency.ts`・`muse-reason-label.ts`）: result_at / purchase_end が無値のとき、absence が not_stated/not_announced のときだけ本登録可。unreadable は `srv_unreadable:<項目>`、それ以外（anytime・申告なし）は `srv_missing:<項目>` で保留し、日本語で表示。
- P0-3（`register.ts`）: result_end→resultEndDate、既存抽選への補完に result_end・receive_start/receive_end を追加（既存が未確認/空のときだけ）、price・receive_place は memo に明記（価格列は新設しない）、apply_url を情報源URL一覧へ追加、target_stores は「店名（都道府県）」形式から都道府県を保持、受取期間があれば購入／受取分離を有効化。

## テスト
- 追加: `p0-fields.test.ts`、`validate.test.ts`（全項目申告）。既存fixtureは `test-fixtures.ts` で全項目申告に対応。
- vitest 全体: 393ファイル合格・4097テスト合格。tsc・eslint 問題なし。

## DB変更
- なし（マイグレーションなし・本番へは未反映）。

## 未対応（本PRの範囲外）
- P1（4〜8）、P2（9〜11）。「抽選詳細にそのまま表示」は登録入力までを検証済みで、画面表示の実機確認は未実施。
- 実際にMuse側（送信元）が全24項目を送る必要がある。送信側の更新は別途。
