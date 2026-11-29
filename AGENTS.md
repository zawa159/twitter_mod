# twitter_mod の開発ルール

作業前に [AddonPrograms の共通ルール](../AGENTS.md) を確認してください。

- プロジェクトルートから `npm.cmd --prefix e2e test` を実行します。
- 手動確認は `npm.cmd --prefix e2e run preview` を使用します。[手順](e2e/README.md)を参照してください。
- 自動テストはログイン不要の模擬ページを使用します。実アカウントを使う確認は専用の preview で手動実施し、ロボット認証は通常の手順で扱います。
- 依存関係、テストレポート、ブラウザプロファイルは Git の対象外です。配布用 ZIP には `e2e/` を含めません。
