# Muse取込の保留・仮登録を抽選候補の一覧内に統合（Issue #241 追加修正）

## 変更点
- 欄外の独自パネル `muse-held-panel.tsx` を廃止。`muse-held-card.tsx`（`MuseHeldCard`／`MuseHeldSheet`）を新設し、`CandidatesView` の同じ `candidate-list` に通常候補と同じカード形式で先頭に並べる。
- カード: 系列＋店舗名、商品名、応募期間・発表（通常と同じ書式）、不足項目バッジ、「保留：理由」。行タップ／「確認・登録」で詳細シートを開く。
- 詳細シートから「承認して登録」「保留」「却下」（既存の `resolveMuseAction` をそのまま利用。検証・権限・履歴保護は変更なし）。
- 件数表示（抽選候補 N件）にMuse分を加算。空表示はMuse分も無いときだけ。
- `listMuseHeld` は、カード用に `fields->store` 等のJSONパス6項目だけを追加で読む（`fields` 全体は読まない。50件上限は従来どおり）。

## テスト
- 追加: `src/components/muse-held-card.test.tsx`（合成データ）。`vitest run src/components src/lib/server/muse-intake` 全件通過、typecheck・eslint 通過。
- 未実施: 390px幅の実画面確認、DB結合テスト（ローカルSupabase未起動）。

## DB変更・本番
- なし。本番DB適用・デプロイは行っていない。`MUSE_REVIEW=on` の既存ゲートも変更なし。

## 未解決・注意
- 「保留」「却下」は従来どおりレビュー記録の追記のみで、`listMuseHeld` は記録済みの提案を除外しない。画面上は却下・承認後に一覧から外すが、再読み込みで再表示される（従来の挙動。除外条件の追加は別途要判断）。
- 本Issue本文の1〜5（店舗マスターからの系列解決）は、この追加依頼の対象外のため未着手。
