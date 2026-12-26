# Issue #248 Claude PRのCI合格後自動マージ

## 変更
- CLAUDE.md §3.1 追加（Claude自身がPR作成、claude/* は自動マージ運用、マイグレーション除外）。
- `docs/ops/auto-merge-claude-pr.yml.proposed`: CI(workflow_run)成功時に、claude/* のPRをsquashマージするワークフロー案。HEAD一致・競合なし・`supabase/migrations/` 非含有を条件とし、不合格・競合・マイグレーション含むPRはマージしない。

## 未完了・要判断
1. **ワークフロー未配置**: GitHub Appの権限上、Claudeは `.github/workflows` を変更できない。利用者が上記 `.proposed` を `.github/workflows/auto-merge-claude-pr.yml` へ配置する。
2. **本番反映との衝突（重要）**: mainへのマージはVercelの自動デプロイで本番に反映される。「本番デプロイは自動化しない」と両立させるには、(a) 自動マージ対象を文書のみ変更のPRに限定、(b) Vercelの Ignored Build Step で claude 由来のmain更新を止める、(c) 本番反映を了承済みとして許容、のいずれかが必要。現行挙動は変更していない。
3. リポジトリ設定: Actionsの「PR作成/承認を許可」、ブランチ保護の必須チェック `check` の確認が必要。
4. 合成確認（実PRでの動作）は未実施（ワークフロー未配置のため）。DB適用・デプロイなし。
