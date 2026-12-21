# I2: Muse取込の受付API（2026-12-21）

## 変更
- `POST /api/muse/proposals`（バッチ受付）・`GET /api/muse/proposals/status?batch_id=`（照会）。実装は `src/lib/server/muse-intake/`（validate / auth / service / http）。
- `src/proxy.ts` の認証ガードの除外に `api/muse/` を追加（Bearerトークン認証のため。無いと /login へ転送される）。
- `scripts/run-db-tests.mjs` にI1・I2のDBテストを追加。
- DB変更: なし（I1の3表のみ使用。マイグレーション追加なし）。lotteries 等へは書かない。

## 候補（collection_candidates）の確認結果
- status: auto_registered/pending/excluded/duplicate/failed。job_state: pending/processing/completed/skipped/retry/review/failed。kind: new/update。
- 既存の dedupe_key 規約: X投稿は `x:<投稿ID>`、その他は正規化URL（`normalizeUrl`）。unique(household_id, dedupe_key) の点検索で特定。
- Muse由来の新規候補: status=`pending`、job_state=`skipped`（旧収集ワーカーが拾って再解析しないため）、kind=`new`、draft=null。既存の収集サービスは再利用せず（旧方式を変えないため）、同じ規約の直接insert。
- 登録案: `registration_proposal_replace` 経由。proposal_key は既存の `proposalKey()`、input_hash はサーバー算出（正規化した入力のSHA-256先頭16桁。fetched_at は含めない）。verified=false、mode=real、model_id=muse。

## 応答の件数の意味
accepted=新規（版1）、superseded=入力変化で版を追加（旧版は superseded）、unchanged=同一入力、rejected=理由コード付き。

## 未確認・判断事項
- レート制限は `result_summary.token_id` で集計（列追加なし）。再送・拒否された要求は数えない。
- status照会は (household_id, batch_id) で1行取得。batch_id に索引なし（世帯内のバッチ数は小さい前提）。索引追加が必要ならI3以降でマイグレーション。
- scope不足(403)は、DBのCHECKが scopes を `proposals:write` のみ許可するため、DBテストでは再現できない（コードの分岐のみ）。
- Muse由来の `pending`/`skipped` 候補がアプリの確認画面でどう見えるかは未確認（実機・画面は未確認）。
- 404 `not_found`（照会で該当なし）と 500 `server_error` は仕様のコード一覧に無いため追加した。
- 同時の同一キー要求は両方処理されうるが、提案は input_hash で冪等、バッチ記録は unique で先着の結果を返す。
