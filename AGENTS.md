# twitter_mod の開発ルール

作業前にこのファイルと [TASKS.md](TASKS.md) を読み、親の [AddonPrograms 共通ルール](../AGENTS.md) がある場合は併せて確認する。メインPCとサブPCのどちらでも開発し、`origin/dev` と個別の `TASKS.md` を使って作業を引き継ぐ。

## Git と PC 間の引き継ぎ

1. `git fetch origin`、`git status --short --branch`、`git diff`、`git diff --cached` で作業ブランチ、未コミット変更、未追跡ファイルを確認する。`git rev-list --left-right --count dev...origin/dev` で先行・遅れを確認する。
2. `dev` が `origin/dev` に対して遅れているだけで、安全に取り込める場合は、`dev` 上で `git merge --ff-only origin/dev` を実行する。既存の変更を保全し、分岐や競合があれば状況を報告する。初回セットアップでは既存の `dev` を取得し、[README.md](README.md) の開発手順を使う。
3. 実装とテスト結果を確認し、実機確認の結果と区別して `TASKS.md` を更新する。必要に応じて `AGENTS.md` と `README.md` も更新する。未完了を引き継ぐ場合は、安全にコミットできる差分を選び、未完了の状態、確認済みの範囲、残作業、再開コマンドを記録する。
4. 対象ファイルとステージ差分を確認して `dev` にコミットし、公開するコミットを点検して `git push origin dev` を実行する。個別承認は不要。push 不要・禁止の個別指示があれば優先する。push 後に `git fetch origin` と `git rev-list --left-right --count dev...origin/dev` で両方向 0 件を確認し、コミット ID、版、テスト、残課題を報告する。
5. `main` / `master` への反映はユーザーの実機確認と明示承認後に行う。強制 push、履歴の書き換え、`reset --hard`、`git clean` は禁止する。

本体、開発文書、テスト・診断・preview、依存関係定義とロックファイルを `dev` に保持する。未追跡ファイルは内容を確認してから個別に追加する。依存関係の実体、仮想環境、プロファイル、テスト成果物、診断ログ、ZIP、一時ファイル、PC 固有設定、Cookie・API キー・Webhook URL などの認証情報や環境変数の実値は Git の対象外とする。必要な設定は手順や実値を含まないサンプルに記載する。

拡張機能本体を変更する場合は、テスト後に `manifest.json` の `version` を正式版基準の `X.Y.Z.B` とし、既知の最大 BUILD の次を使用する。`version_name` は `X.Y.Z.B (dev)` とする。文書・テスト・開発設定だけの変更は採番対象外とする。

## プロジェクト固有の手順

- プロジェクトルートから `npm.cmd --prefix e2e test` を実行します。
- 手動確認は `npm.cmd --prefix e2e run preview` を使用します。[手順](e2e/README.md)を参照してください。
- 自動テストはログイン不要の模擬ページを使用します。実アカウントを使う確認は専用の preview で手動実施し、ロボット認証は通常の手順で扱います。
- 依存関係、テストレポート、ブラウザプロファイルは Git の対象外です。配布用 ZIP には `e2e/` を含めません。
