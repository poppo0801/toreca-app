# E3 第二弾（1項目目）: loadAppData の lotteries 列を絞る

- 変更: `loadAppData` が `lotteries` を `select("*")` で読んでいたのを、`mapLottery` が使う列だけに変更（`LOTTERY_APPDATA_COLS`）。
  読まなくなった列: `merged_sources`（統合した情報元の元データ・内部データ）、`auto_dedupe_key`、`import_key`、`exclusion_reason_*`、`confirmed_by_profile_id`、`updated_by_profile_id`、`cautions_updated_at`、`household_id`、`archived_at`。
- 安全策: 列の不一致でエラーになったら `"*"` で取り直す（表示内容は変わらない）。
- 判定ロジック・AppData の中身は不変。`audit_logs` の before/after や `update_history` は画面で使うため残した。
- テスト: `src/lib/server/lottery-appdata-cols.test.ts`（列リスト・通常時1回取得・エラー時の取り直し）。vitest src 全体 通過。
- 削減見込み: 未計測（`merged_sources` の実サイズは本番未参照のため不明。0とは扱わない）。
- DB変更なし。DB統合テスト・build は未実行（Docker上のローカルSupabaseが動いていないため）。
- 未着手: 他テーブルの列絞り、遅延取得、呼び出し元別の軽量化、先読みの早期終了。
