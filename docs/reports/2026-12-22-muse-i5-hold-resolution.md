# I5: Muse取込の保留解消（例外処理）

日付: 2026-12-22 ／ Issue #228 ／ 状態: **実装済み・合成データのローカルDBで検証済み。本番未適用・未有効化**（DB変更なし＝新規マイグレーションなし）

## 変更要約
- `muse-intake/resolve.ts`: 保留・仮登録の一覧（`listMuseHeld`）・詳細（`loadMuseDetail`）・解消（`resolveMuseProposal`: approve_with_edits／hold／reject）。
- `muse-intake/register.ts`: I3の登録部を `registerInput` に切り出し（挙動不変）。自動本登録・人の承認が同じ登録サービス（`saveLottery`）を使う。記録の主体は `muse_auto`／`human_approved`。
- 画面: 既存の抽選候補画面（`/lotteries/candidates`）の上に `MuseHeldPanel`（一覧は要点のみ、操作は項目を開いた詳細）。操作は `muse-actions.ts`。
- テスト: `tests/muse-intake-resolve.integration.test.ts`（5件）。`scripts/run-db-tests.mjs` に登録。

## 現行方式の確認結果（最初に確認すること）
1. 既存の `recordReview`（`registration_proposal_reviews`）は**記録のみ**で、承認から lotteries へ登録する既存経路は無い。I5の承認は I3 の登録サービス再利用で新設した。
2. Muse由来は `registration_proposals.model_id='muse'`（`prompt_version='muse-i2'`・`mode='real'`）で識別。保留理由は `held_reasons`、登録の記録は候補の `draft.museAuto[proposal_key]`。一覧は `fields` を読まず（軽い列＋`draft->museAuto` のJSONパスのみ・50件上限）、詳細で1件だけ `fields` を読む。
3. 照合: 候補の `lottery_id`、および `auto_dedupe_key` 一致の抽選。

## 判断の記録
- **既定OFF**: 既存の `proposalSurfaceEnabled` はローカル開発／本番シャドー閲覧用で、Muse（本番想定）には使えないため、別スイッチ `MUSE_REVIEW=on` を新設（本番有効化は別承認）。
- **権限**: 既存の管理者判定 `isAdminProfile` ＋ 利用者セッション（RLS）で提案を読む（他世帯は見えない）。登録の書き込みだけサービス権限で、世帯は利用者の世帯に固定。
- **edits**: 修正した項目だけを「人が確認した値（observed）」として登録入力に反映。AIの推測（inferred／unknown）は昇格させない。AIの元の値（`registration_proposals`）は不変。修正は `registration_proposal_reviews.edits` に追記。
- **二重登録の防止**: 候補の museAuto（registered／duplicate_skipped）・`lottery_id`・`auto_dedupe_key`で判定し、再承認・再送は既存の抽選を返すだけ。取り消し済み（cancelled）は承認でも復活させない。
- **複数商品の提案**は1提案＝1件の原則のため承認を拒否（商品を1つに修正してから）。
- 通常経路（自動本登録）の挙動は不変。旧方式は未変更。

## 設計と既存コードの食い違い・未確認
- スイッチOFFによる保留は `held_reasons`／museAuto に理由コードが残らない（I3の挙動）ため、画面は「検査は通過（自動本登録の停止中など）」と表示する。理由コードの保存はI3の変更になるため未着手。
- `auto_dedupe_key` が作れない案件（マスター未登録）は、同時承認の二重登録を一意制約で防げない（I3と同じ限界）。
- 画面の390px実機スクリーンショット・iPhone実機は**未確認**（合成データのDB結合までの検証）。
- reject/hold 後の一覧からの除外は未実装（記録のみ。同じ提案は一覧に残る）。再レビューの履歴は追記される。

## テスト結果（ローカルSupabase・合成データのみ。本番へは接続していない）
- 単体＋全体 `vitest run`: 383ファイル／4044テスト合格（DBテストはスキップ）。
- DB結合（`RUN_DB_TESTS=1`）: muse-intake-resolve 5件・register・api・foundation 計27件 合格。
- 受け入れ条件: 承認で1件だけ登録・editsが反映・候補に lottery_id／再承認と再送で二重登録なし／登録済み（dedupe一致）は照合表示され再登録されない／reject・hold は登録せずAI値不変／非管理者・他世帯・不正項目は拒否。
- lint エラー0（警告145は既存）／typecheck 合格／`next build` 合格。
- 全 `npm run test:db`（約180スイート）は未実行（実行時間のため）。I3・I5に関係する4スイートのみ。

## 次の対応
- ユーザー判断: 本番有効化（`MUSE_REVIEW`）・I6（通し検証）。I4（PR #227）のマージ後に競合確認。
