# I4: Muse取込のトークン管理画面（2026-12-21）

## 変更点
- `/settings/muse`（設定 > データ > 「Muse取込（トークン・スイッチ）」。管理者プロフィールにだけメニュー表示）。
- トークン: 発行（名前・任意の有効期限）／一覧（名前・作成・期限・最終使用・失効。ハッシュ非表示）／失効（即時）／再発行（新発行→旧失効。名前・未来の期限を引き継ぐ）。原文は発行・再発行の直後に1回だけ画面の状態に保持し、閉じると消える（URL・DB・ログ・監査に残さない）。DBはSHA-256のみ（I2の認証前提のまま）。有効トークンは世帯あたり10件まで。
- スイッチ: 取込／自動本登録／段階。確認ダイアログ付き。初期値（OFF/OFF/proposals_only）は変更なし。段階を proposals_only に戻すと自動本登録もOFF。環境変数の停止スイッチ（MUSE_INTAKE_DISABLED / MUSE_AUTO_REGISTER_DISABLED）が有効なときは画面に警告（値は出さない・有無のみ）。
- 権限: ログイン → 世帯（currentHouseholdId）→ 管理者プロフィール（既存 `isAdminProfile`）。読み取りも管理者のみ。表は service_role 専用のため、認可通過後のみ `adminDb()` を使い、世帯は常に自世帯に固定（引数で世帯を受け取らない）。
- 監査: 既存 `audit_logs`（追記専用）へ発行・失効・スイッチ切替を記録（操作者のauth user/profile・時刻）。after_json は名前・期限・スイッチ値のみで、原文・ハッシュは入れない。DB変更（マイグレーション）なし。

## 変更ファイル
`src/lib/server/muse-intake/admin.ts`（＋`admin.test.ts`）／`src/app/(app)/settings/muse/{actions.ts,page.tsx}`／`src/components/muse-intake-admin.tsx`／`src/components/settings-view.tsx`（メニュー1行）／`tests/muse-intake-admin.integration.test.ts`／`scripts/run-db-tests.mjs`（新テストを追加）

## テスト（ローカルSupabaseのみ・合成データ）
- lint: エラー0（警告145は既存）／typecheck: 通過／`npm test`: 4040 passed・971 skipped／build: 通過。
- DB結合（muse-intake-admin / api / register / foundation の4ファイル）: 26件 全て通過。
- 確認内容: 原文はDB・一覧・監査に無い／失効→受付API 401／再発行で旧401・新200／取込OFFで503／proposals_only では自動本登録ゲートOFF・環境変数優先／他世帯のトークンは失効・再発行・一覧不可／anon・一般ログインは表を読めない・書けない。

## 未実施・未確認
- `npm run test:db` の全件（約150ファイル）は未実行（Muse関連4ファイルのみ実行）。
- 画面（390px）の実機・スクリーンショット確認は未実施（未確認）。サーバーアクション経由の認可（isAdminProfile）は単体の自動テストなし（既存の管理操作と同じ関数を再利用）。
- 管理者判定の profileId は既存方式どおりクライアントから渡される（RLSで自世帯のプロフィールに限られる。本人認証ではない）。既存方式との整合を優先し変更していない。

## 制約・次
- 本番適用・本番トークン発行・有効化は未実施（別承認）。I5（保留解消画面）は未着手。
