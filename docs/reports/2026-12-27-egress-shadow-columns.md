# Egress削減: シャドー一次判定・優先順位・再確認の列絞り（Issue #258）

- `shadow/worker.ts` triagePass: 先に `status` と `draft->triage->>hash` だけ読み、判定が要る候補（世帯ごと先頭12件）だけ `last_good`・`draft` を読む。
- `shadow/priority.ts`: 候補は締切2項目だけ、登録案は `fields->deadline->>value` だけ読む。
- `collector/run.ts` recheckPages: 一覧で `draft` を読まず、内容変更を検出した候補だけ個別に読む。
- 挙動は不変。DB変更なし。型検査・shadow/collector のテスト通過。
- 未実装: 「変更が無い回の丸ごと省略」。状態の保持が必要で取りこぼしリスクがあるため、列絞りの実測後に判断する。
- 削減量は実測前（想定）。本番反映後の日次PostgREST量で確認する。
