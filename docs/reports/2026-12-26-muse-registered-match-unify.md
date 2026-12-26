# Muse取込: 登録済みと一致した提案の自動解消・表示統一・件数一致（Issue #245）

## 変更点
- `register.ts` routeItem: 候補が登録済みの抽選に紐付き、Museの記録が無い場合は、保留・仮登録にせず `duplicate_skipped`（完了扱い）で記録して "skipped" を返す。応募状況（applications）は従来どおり後段の `applyForItem` が既存抽選へ反映する。再送でも同じ結果（冪等）。
- `resolve.ts` listMuseHeld: 登録済みの抽選に紐付く保留（既存分）を一覧に出さない → 次の表示で自動解消。人の承認は不要。
- `muse-reason-label.ts`（新規）: 保留理由コードを日本語化。カード・詳細で使用。
- `muse-held-card.tsx`: 詳細シートの独自の項目羅列（chain: … [observed]・引用）をやめ、商品・店舗・系列・締切などを通常の候補と同じ「項目名／値」で表示。推測値は「（推測）」、未確認は「未確認」。
- `count-action.ts`: 抽選管理の「抽選候補 N件」に、候補画面と同じ関数で数えた Muse保留数を加算し、表示カード数と一致させる。

## テスト
合成データで追加: route-registered.test.ts、muse-reason-label.test.ts。muse-held-card.test.tsx を更新。vitest（src/lib/server/muse-intake・src/components）533件成功、tsc・eslint エラーなし。

## DB変更・本番
なし（マイグレーションなし）。本番DB適用・デプロイは未実施。

## 未確認・注意
- 390px幅の実画面スクリーンショットは未確認。
- 既存の保留分は、候補が抽選に紐付いている場合のみ一覧から消える。dedupe key のみ一致（候補未紐付け）の分は、再送時に既存の登録処理で重複スキップされる。
- 一覧の保留数は上限50件のため、バッジも同じ上限で数える。
