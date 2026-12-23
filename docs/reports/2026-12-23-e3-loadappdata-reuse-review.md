# E3 第四弾: loadAppData の再利用・早期終了の確認と件数上限の影響範囲（調査のみ・コード変更なし）

Issue #229。表示内容・判定ロジックは変更していない。DB変更なし。本番接続なし。

## 1. 呼び出し元ごとの確認（再利用・早期終了）
| 呼び出し箇所 | 回数 | 判断 |
|---|---|---|
| reevaluate.ts:105 | 開始時1回 | 必要 |
| reevaluate.ts:205 (reconcile後) | 登録ごと | 統合で既存の抽選が変わるため再読込が必要 |
| reevaluate.ts:219 (並行登録の統合) | 登録ごと | appendSourceUrl で既存抽選の source_urls が変わる（AppData.sourceUrls に出る）ため再利用不可 |
| reevaluate.ts:229 (登録後) | 登録ごと | 同じ回の二重登録防止。必要 |
| reevaluate.ts:271 (processQueue後) | 1回 | processQueue は「登録」以外でも抽選を更新する（補足投稿での条件更新 run.ts:1112、統合時の source_urls 追記 run.ts:1304-1386）。`registered==0` での省略は判定入力を古くし得るため見送り |
| run.ts:1483 / 2028 | 実行ごと1回 | 必要 |
| run.ts:1898 (processQueue内) | 登録ごと | 既に登録時のみ再読込（早期終了済み） |
| memos.ts:85 | opts.data があれば再利用済み | 対応済み |
| enrich.ts:75 | `??=` で遅延・1回 | 対応済み |
| identify-pass.ts:62 | 1回 | 必要 |

結論: 変化なしを安全に証明できる箇所がなく、今回は変更なし。無理に再利用すると判定入力が古くなり得る。
将来案: 書き込み側が「変更した抽選ID」を返し、差分だけ再取得する（設計が必要。別Stage）。削減量は未計測。

## 2. 件数上限の影響範囲（変更なし・提案のみ）
- applications / lottery_items / application_item_results: 各2万、purchase_items: 5万、purchases / sales: 各2万、lotteries / lottery_management: 各5000。
- 上限は「欠け」の防止であり、下げると一覧・集計・重複判定の入力が欠ける。引き下げは非推奨。
- 提案: ①本番の各テーブルの実行数・平均行サイズを読み取り専用で実測（承認のうえ）②画面別（購入・売上画面など）の遅延取得を検討③ジョブ用と画面用でテーブルを分ける場合は呼び出し元ごとの影響確認が必要。
- 削減見込み: 未計測（0とは扱わない）。
