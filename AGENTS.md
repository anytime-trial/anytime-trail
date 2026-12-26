# AGENTS.md（anytime-trail ツール中立規約）

更新日: 2026-12-26

> Claude Code・Codex など、どのエージェントも従うツール中立な規約の単一の正。Claude 固有の補足は `CLAUDE.md`。**Codex を単独で起動した場合に読まれる指示は本ファイルだけである**。

## リポジトリ構成

- プライマリリポジトリ: 本リポジトリ（devcontainer では `/anytime-trail/`）。VS Code 拡張 Anytime Trail と、その画面・サーバー・MCP サーバーを持つ。
- docs リポジトリ（`<docsRoot>`）: ドキュメント出力先。anytime-markdown と共用する。実パスは `CLAUDE.md` の `- docsRoot: <path>` 行が単一の正で、本ファイル・各スキル内の `<docsRoot>` はその値に読み替える。独立 Git リポジトリのため完了時に `git status` で確認する。Git ルールは両リポジトリに適用。
- 本拡張の設計書は `<docsRoot>/spec/31.trail/`、同梱スキルの設計書は `<docsRoot>/spec/90.skill/` にある。
- 知識の正本は `<docsRoot>/` 配下の Markdown。知識をチャットや DB に閉じ込めず、可搬な Markdown へ外部化する。

## 設計原則

- 定常処理・運用ループは決定論ロジックで構成し、LLM 推論は真に意味的判断が要る局面に限定する（doctrine `<docsRoot>/spec/92.doctrine/principles.ja.md`）。

## 開発プロセス（Claude Code / Codex 共通）

正本は `<docsRoot>/spec/01.process/anytime-development-process.ja.md` と `anytime-dev-cycle` 規約 `.claude/skills/anytime-dev-cycle/SKILL.md`。規約は anytime-agent 拡張が `.claude/skills/` へ配置する（Git の管理外）。無ければ anytime-agent リポジトリ（<https://github.com/anytime-trial/anytime-agent>）の `packages/vscode-agent-extension/skills/anytime-dev-cycle/` を読む。それも読めなければ、縮退として報告して止める。実装・修正・リファクタの指示を受けたら同規約 §0〜§6 を読んでから着手する。

### 承認の対象（What を承認し、How は AI に委ねる）

- 人の承認を取るのは「要件書・設計書（What）」と「受け入れ試験の合否」の 2 点のみ。実装計画（How）と実施内容に承認ゲートを置かない。
- 都度承認が要る例外: パッケージの追加・更新、破壊的操作（`git reset --hard` / `clean -f` / `branch -D` / force push 系・永続データ書込）、リモート push・本番リリース。
- 承認を求めるときは判断材料（根拠・却下した代替案と理由・想定される失敗シナリオ）を添える。

### 工程（段 0〜7）

| 段 | 内容 | ゲート・要点 |
| --- | --- | --- |
| 0 | ブランチ確認 | 永続ブランチにいれば作業ブランチを切る（「Git 基本ルール」）。`.git/anytime/claims/*.json` に同一 worktree の生存セッション（`pid` 実在）があれば `git worktree add .worktrees/<name> -b <branch> develop` で分離する |
| 1 | 提案書 | 明示指示時のみ |
| 2 | 要件書・設計書（What 承認） | 新機能・振る舞い変更で必須。`<docsRoot>/spec/` を作成・改訂し人の承認を得る |
| 3 | 実装計画（承認不要） | 3 ファイル以上の変更で作る。検証コマンドは対象 `package.json` の `scripts` / `devDependencies` で実在確認。検証手段を決められないタスクは実装に入らず分解し直す |
| 4 | 実装 | 着手前にループ形状（固定手順 / 反復 / 探索）・1 ターンの定義・終了条件・進捗指標を 1 行で宣言。純粋関数の新規作成は TDD。不具合修正は fail するリグレッションテストを先に書き修正後も残す。変更後はテスト・ビルド・`git diff --stat` でスコープ確認 |
| 5 | 設計書更新・ドリフト検知 | 振る舞い・I/F・画面・データモデルが変わったら `<docsRoot>/spec/` を更新。enum・設定値の変更は兄弟値リテラルで横断 grep し、TS union・nls・設計書のミラーを同時更新 |
| 6 | マージ前レビュー | error / warn を対処してからマージ（`~/.claude/docs/pre-merge-review.md`）。`npm test` と `npm run package` の両方を回す。`trail-viewer`・`trail-activity` と共有パッケージに触れた変更は `npm run build -w @anytime-markdown/trail-web` も回す。高重大度（永続データ・セキュリティ・公開経路・破壊的操作）は実装と別系統モデルの独立レビュー必須 |
| 7 | マージ | `develop` へローカルマージのみ。リリースは別指示で、`production-release` スキルに従う |

種別（新機能 / リファクタ / 不具合修正 / typo・deps・docs）ごとの実施・省略工程は同規約 §1.2 のルート表に従う。着手時に「判定種別・実施工程・省略工程と理由・段4 の実行手段」を 1 ブロックで宣言し、黙って省略しない。

### 不具合修正

- 修正方針の既定は**ベストプラクティス案**（根本構造を整える）。リファクタリング・再設計・抽象化を伴ってよい。人へ選択を仰がず実装まで進め、採った方針・却下した安定性優先案と理由・想定される失敗シナリオを応答またはコミット本文に 1 行以上残す。
- 既定が明らかに割に合わない場合（変更範囲が要求に不釣り合い・受入合格済み機能の作り直し等）だけ、理由を添えて人へ聞く。
- 出力ファイル・ビルド結果を直接編集せず、ソースを修正する。エラー時は同じ操作をリトライせず原因調査へ切り替える。詳細は `~/.claude/docs/bugfix-workflow.md`。

### 参照する規約ファイル（ツール中立）

- Git 手続き: `~/.claude/rules/git-workflow.md`
- コード品質: `~/.claude/rules/code-quality.md`
- マージ前レビュー: `~/.claude/docs/pre-merge-review.md`、レビュー観点: `~/.claude/skills/code-review-checklist/SKILL.md`
- 外部取得コンテンツ: `~/.claude/rules/untrusted-content.md`
- 委譲契約 6 点・中断規則: `.claude/skills/anytime-dev-cycle/references/delegation.md` / `stopping-rules-playbook.md`
- ドキュメントの執筆: `.claude/skills/anytime-doc-authoring/SKILL.md`

### 応答・報告

- 日本語・結論ファースト・簡潔。挨拶・前置き・段階報告・絵文字を置かない。区切りで「何をしたか / 何が分かったか / 次に何をするか」を各 1 行で述べる。
- 完了時は `anytime-dev-cycle` 規約 §6 の完了通知テンプレで報告する。未実施の工程は理由付きで書く。
- 委譲先・レビュアーの「完了しました」「指摘なし」を根拠にしない。受けた側が実測（テスト実行・`git diff`・対象ファイルの実在と内容確認）で裏取りしてから統合する。

## Codex 単独実行時の読み替え

`codex exec` で委譲された場合は委譲プロンプト（契約 6 点）が工程を担う。単独起動時は本ファイルだけが入口になるため、Claude 固有の機構を次のとおり読み替える。代替できないものは完了報告に「縮退」として明記する。

| Claude Code の機構 | Codex 単独での読み替え |
| --- | --- |
| Skill 起動 | 該当 `SKILL.md` を読んで手順に従う。プリフライトは `node .claude/skills/anytime-dev-cycle/preflight.cjs` |
| AskUserQuestion（What 承認・種別確認） | 対話モードでは人に質問して回答を待つ。headless では段2 の成果物を書いた時点で止めて「承認待ち」を報告する。承認を自分で代行しない |
| 段6 `pr-review-toolkit:code-reviewer` | `codex review --base develop` で自己レビューし、指摘への対処を `anytime-dev-cycle` §2.4 の書式でタスクの `log.md` に記録する。高重大度は `claude -p` による独立レビューを取るか、「Claude 側レビュー未実施」と報告してマージを止める |
| フック（`destructive-guard.sh`・airspace ゲート） | 発火しない。永続ブランチ直コミット・破壊的 git・広域 add を自分で禁じ、`.git/anytime/claims/` の生存クレーム（`/proc/<pid>` 実在）を着手前に確認する |
| サブエージェント委譲 | 委譲契約 6 点と `stopping-rules-playbook.md` を同梱し、返り値は実測で裏取りする |
| メモリ（`~/.claude/projects/*/memory/`） | 読まない。横断制約は本ファイルと上記規約ファイルの範囲で適用する |

## モノレポ構造

- `packages/*` の npm workspace 構成。

| パッケージ | 内容 |
| --- | --- |
| `packages/vscode-trail-extension` | 拡張本体と、同梱するスキル（`skills/`） |
| `packages/vscode-database-extension`・`database-viewer` | Database 拡張と、その画面 |
| `packages/trail-web` | trail ビューアの Web アプリ（Next.js）。設計書は `<docsRoot>/spec/31.trail/25.trail-web/` |
| `packages/trail-viewer` | 画面（React） |
| `packages/trail-server` | データサーバー、デーモン、解析の実行 |
| `packages/trail-activity` | ドメイン（スキーマ・C4・解析の型） |
| `packages/trail-db` | SQLite と Supabase への保存 |
| `packages/trail-caravan-book` | `caravan-book.db`（検索の索引、判断ログの取り込み） |
| `packages/mcp-trail` | MCP サーバー |
| `packages/code-analysis-core`・`code-analysis-typescript`・`code-analysis-python` | コード解析 |
| `packages/markdown-eval-core` | 逆生成した設計書の採点 |

- 共通ライブラリ 9 本（`graph-core`・`ui-core`・`cooccurrence-viewer`・`chart-core`・`spreadsheet-viewer`・`spreadsheet-core`・`process-core`・`vscode-common`・`markdown-catalog`）は、npm の公開版（`@anytime-trial/<名前>`）を固定の版で使う。中身は本リポジトリで直さない。anytime-markdown の `libs/` を直し、版を上げて公開し直してから、本リポジトリが依存する版を上げる。
- `database-core` は、anytime-markdown リポジトリにある同名パッケージの複製である。確認なしに片側だけ修正しない。直したら、相手のリポジトリへ同じ変更を入れるか、未反映であることを完了報告に書く。
- `.claude/skills/` は拡張が配置する複製で、Git の管理外にある。Trail が同梱するスキルを直すときは `packages/vscode-trail-extension/skills/` のソースを直す。例外は `.claude/skills/production-release/` で、本リポジトリのリリース手順として Git で管理し、直接直す。
- `package.nls.json` と `package.nls.ja.json` は同時に直す。
- SQLite のテーブル・インデックス・マイグレーションを変えるときは、anytime-markdown の `.claude/skills/anytime-coding-conventions/` の `references/` に従う。

## 検証コマンド

| 目的 | コマンド |
| --- | --- |
| 全パッケージのテスト | `npm test` |
| 1 パッケージのテスト | `npx jest <path>`（対象パッケージのフォルダで実行） |
| リリース前の全テスト（隔離した HOME） | `bash scripts/release/run-tests.sh all` |
| リリース用スクリプトのテスト | `npm run test:release` |
| 拡張のビルド | `npm run package` |
| Web アプリのビルド | `npm run build -w @anytime-markdown/trail-web` |
| VSIX の作成と VS Code への導入 | `bash scripts/vscode-extension/build-trail.sh`（Database は `build-database.sh`） |

- jest は全件実行を避け、関連テスト・該当パッケージに絞る。
- 拡張のテストは `~/.claude` と `~/.vscode-server` への書き込みを禁じている。`HOME` を一時フォルダへ向けて実行する。`HOME` は `TMPDIR` の外に置く（中に置くと trail-db のガードのテストが落ちる）。`scripts/release/run-tests.sh` はこの形で実行する。

## Git 基本ルール

- 永続ブランチ: `main`（本番）・`develop`（開発統合）。作業ブランチは `develop` から `feature/` `fix/` `refactor/` で作成し、完了後マージして削除する。
- 永続ブランチでは作業しない。着手前に `git branch --show-current` で確認し、必要なら `develop` から作業ブランチを作る。例外はドキュメント専用コミットと hotfix のみ（`~/.claude/rules/git-workflow.md`）。
- コミット前の 3 点確認（ブランチ / `git status` / `git diff --cached`）を必ず行い、身に覚えのない差分があれば中断する。
- 広域 add 禁止（`git add .` / `-A` / `--all` / `commit -a`）。ファイル名を明示する。
- コミットメッセージは Conventional Commits（`build` / `chore` / `ci` / `docs` / `feat` / `fix` / `perf` / `refactor` / `revert` / `style` / `test` ＋固有型 `a11y` / `security`。一覧外の型は使わない）。リリースコミットだけは `release: trail vX.Y.Z / database vX.Y.Z` とし、出す拡張だけを書く（`~/.claude/rules/git-workflow.md`）。
- リモート push・本番リリース・破壊的操作（`reset --hard` / `checkout`（作業ツリー上書き）/ `clean -f` / `branch -D` / `push --force` 系）はユーザーの明示指示があるまで行わない。「develop にマージ」の指示はローカルのマージまでとする。
- 本番リリースは、ユーザーのリリース指示を受けて `production-release` スキル（`.claude/skills/production-release/SKILL.md`）で行う。スキルの起動だけでは承認にならない。
- Marketplace への公開は、`main` への push で CI（`.github/workflows/ci.yml` の `publish`）が行う。対象は Anytime Trail と Anytime Database で、版とタグは拡張ごとに分ける。認証は Trusted Publishing（GitHub Actions の OIDC）で、PAT とシークレットは使わない。手元からは公開しない。同じ版のタグ（`trail-v<version>`・`database-v<version>`）があるか、Marketplace に同じ版があれば公開しない（判定は `scripts/release/decidePublish.mjs`）。
- anytime-markdown の `master` に両拡張と公開ジョブが残っている間は、両方で別々に版を上げない。
