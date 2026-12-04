# twitter_mod の開発ルール

作業前に [AddonPrograms の共通ルール](../AGENTS.md) を確認してください。

Git 運用は [共通ルールの Git と作業報告](../AGENTS.md#git-と作業報告) に従う。dev で自動テストと `TASKS.md` の更新を行い、コミットと origin/dev への push は個別承認なしで実施できる。正式版として利用する main/master への反映には、ユーザーによる実機確認と明示承認が必要。

- プロジェクトルートから `npm.cmd --prefix e2e test` を実行します。
- 手動確認は `npm.cmd --prefix e2e run preview` を使用します。[手順](e2e/README.md)を参照してください。
- 自動テストはログイン不要の模擬ページを使用します。実アカウントを使う確認は専用の preview で手動実施し、ロボット認証は通常の手順で扱います。
- 依存関係、テストレポート、ブラウザプロファイルは Git の対象外です。配布用 ZIP には `e2e/` を含めません。
