# Muse取込: 締切経過でも応募状況つきなら登録可（Issue #243）

## 変更点
- `src/lib/server/muse-intake/sufficiency.ts`: `srv_deadline_past` を、`applications` が空の提案にだけ付ける。応募状況（応募済み・当選・落選）つきの提案は、締切が過去でも他の条件を満たせば本登録候補になる。
- 他の必須項目・observed根拠・一次情報・応募単位・URL出所・unknowns・日付解釈（`srv_deadline_unparseable`、`srv_deadline_before_start`）の条件は従来どおり。

## テスト
- `sufficiency.test.ts` に合成データで追加: applications つき＋過去締切は理由なし・register_candidate／applications なし＋過去締切は `srv_deadline_past`／applications つきでも日付解釈不能・URL欠落は保留。
- `vitest run src/lib/server/muse-intake` 44件成功、`tsc --noEmit` エラーなし。

## DB変更・本番
- DB変更なし。本番DB適用・デプロイは行っていない（マージ後の反映は利用者の判断）。

## 未解決・次の対応
- 保留済みの19件は自動では再処理されない。反映には、マージ・本番反映後にMuseから再送信が必要（未確認）。
- 登録処理（register.ts）に別の締切過去チェックは無いことをコード上で確認。実データでの登録は未確認。
