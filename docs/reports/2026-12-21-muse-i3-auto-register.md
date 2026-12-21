# I3: Muse取込の自動本登録（十分基準の再検証・重複スキップ・取り消し）

日付: 2026-12-21 ／ Issue #222 ／ PR #223 ／ 状態: **実装済み・合成データのローカルDBで検証済み。本番未適用・未有効化**（DB変更なし＝新規マイグレーションなし）

## 変更要約
- `sufficiency.ts`（純粋関数）: 「十分」基準のサーバー側再検証。クライアントの decision=register だけでは本登録しない。理由は固定コード（`srv_*`）。
- `register.ts`: 振り分け・自動本登録（既存の `saveLottery` を再利用）・重複スキップ・スイッチ・取り消し（`cancelMuseRegistration`）。
- `service.ts`: 提案保存の直後に振り分けを接続。`verified` と `held_reasons` にサーバーの再検証結果を保存。応答に `registration`（registered / provisional / held / skipped）を追加（既存キーは不変）。
- テスト: `sufficiency.test.ts`・`register.test.ts`（単体）、`tests/muse-intake-register.integration.test.ts`（ローカルDB）。`scripts/run-db-tests.mjs` に登録。

## 判断の記録
- **接続位置**: `processItem` の提案保存（`registration_proposal_replace`）の直後。`unchanged`（同一内容の再送）でも振り分けを通す（スイッチをONに戻した後の再送で登録できる）。応答は加算のみ。
- **既存登録サービスの再利用**: `saveLottery(asService, autoCollected)`（マスター解決・仮マスター作成・save_lottery_tx_as）、`autoDedupeKey`＋部分ユニーク索引 `lotteries_auto_dedupe_key_uq`、`resolveName`／`loadMasterEntries`（読み取りのみ・バッチ1回）。旧収集の `autoApplyCandidate`（AI最終判断・AppData全件読み）は一覧走査・AI呼び出しを伴うため再利用せず。旧方式・新方式の判定ロジックは未変更。
- **記録の置き場**: 候補の `draft.museAuto[proposal_key]`（登録主体 `muse_auto`・提案ID・版・理由・時刻・抽選ID）。`registration_proposal_reviews` は `reviewed_by = auth.uid()` 必須で、サービス権限からは書けないため使わない。
- **取り消し**: 既存 `excludeLottery`（`exclude_lottery_tx`）は `auth.uid()` 前提でサービス権限から使えないため、同じ表へ直接書く（アーカイブ＋`lottery_exclusions`。物理削除なし・応募/当選/購入の履歴には触れない）。対象 proposal_key を `cancelled` として記録し、同一・内容変更後の再送でも再登録しない。
- **スイッチ**: `MUSE_AUTO_REGISTER_DISABLED=1`／`muse_intake_settings.auto_register_enabled=false`／行なし／`stage=proposals_only`／設定の読み取り失敗のいずれかで本登録のみ停止（held）。受付・仮登録・保留は続く。
- **振り分けの定義**: 本登録＝基準を満たし decision=register。仮登録＝decision=tentative、またはマスター解決が曖昧（フラグ付き・候補は確認待ちのまま）。保留＝decision=register だが基準未達／スイッチOFF／複数商品。スキップ＝登録済み・重複・取り消し済み。decision=exclude/none はどの件数にも数えない。

## 設計と既存コードの食い違い（仕様は変更せず、最小の解釈で実装。要確認）
1. **verified の申告欄が受付形式（I2）に無い** → サーバーが「X以外の一次情報URL（項目の source_url／source_urls／必須項目の evidence_url）が1つ以上あるか」と「必須項目の観測」から導く。申告欄を足すなら契約変更（要承認）。
2. **「対象地域から応募可能」**: 受付形式は内部項目 `fit_region` を受け付けない → `sales_channel`（online/both）・`store_location`・`target_stores` のいずれかが観測で確認できることを最小条件にした。世帯の対象地域設定との照合は未実装（未確認）。
3. **unknowns の「登録可否を左右する項目」**: 自由文の `what` に、項目キー／項目名（product・store・chain・target_stores・deadline・apply_unit・apply_method・store_location・sales_channel）が含まれるかで判定（閉じた語彙。数量・価格は対象外）。Muse側が項目キーで申告する前提。
4. **数量不明**: 登録フォームは数量1以上必須のため、数量1・単位 box を仮置きし、メモに「数量・単位は未確認」と記録（推測値を確定値として扱わない）。
5. **複数商品の提案（「A／B」）・店舗ごとに独立した登録（per_store の複数店舗）** は I3 では本登録しない（複数商品は保留。複数店舗の一括登録は未対応）。

## テスト結果（ローカルSupabase・合成データのみ。本番へは接続していない）
- 単体: muse-intake 30件 合格（sufficiency 19・register 4・validate 既存）。
- 全体 `vitest run`: 381ファイル合格／4038テスト合格（DBテストはスキップ）。
- DB結合（`RUN_DB_TESTS=1`）: muse-intake-register 8件・muse-intake-api・muse-intake-foundation 計22件 合格。
- lint: エラー0（警告145は既存）／typecheck 合格／`next build` 合格。
- 受け入れ条件: 基準を満たす案件は本登録・欠落/X投稿のみ/url_missing/根拠が観測でない案件は保留・再送で二重登録なし・既存抽選と重なる案件はスキップ・スイッチ3種で本登録のみ停止し受付は継続・取り消し後の再送（同一・内容変更）で再登録なし、をいずれも確認。
- 全 `npm run test:db`（約180スイート）は未実行（実行時間のため）。I3に関係する3スイートのみ実行。

## 未確認・限界
- 本番DB・実データ・実Museでの動作は未確認（禁止事項）。有効化は別承認。
- 保存後に候補への紐付けが2回失敗した場合、`auto_dedupe_key` が作れない案件（マスター未登録の系列・商品）は再送で重複登録し得る（キーがあれば防止）。
- 複数の受付が同時に同一案件を処理した場合の防止は `auto_dedupe_key` の一意制約に依存（キーが無い案件は未保証）。
- マスター一覧は登録サービスと同じ読み方（世帯のマスター表を、バッチごとに1回）。提案・抽選の一覧走査はしない。

## 次の対応
- I4（トークン管理画面）・I5（保留解消・取り消し画面）。取り消しの画面は `cancelMuseRegistration` を呼ぶ想定。
