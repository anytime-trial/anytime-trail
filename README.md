# anytime-trail

VS Code 拡張 **Anytime Trail**（`anytime-trial.anytime-trail`）と、trail ビューアの Web アプリのリポジトリ。

拡張の説明は [packages/vscode-trail-extension/README.ja.md](packages/vscode-trail-extension/README.ja.md)（[English](packages/vscode-trail-extension/README.md)）にある。

## 構成

npm workspace で 22 パッケージを持つ。

| パッケージ | 内容 |
| --- | --- |
| `packages/vscode-trail-extension` | 拡張本体と、同梱するスキル（`skills/`） |
| `packages/trail-web` | trail ビューアの Web アプリ（Next.js） |
| `packages/trail-viewer` | 画面（React） |
| `packages/trail-server` | データサーバー、デーモン、解析の実行 |
| `packages/trail-activity` | ドメイン（スキーマ・C4・解析の型） |
| `packages/trail-db` | SQLite と Supabase への保存 |
| `packages/trail-caravan-book` | `caravan-book.db`（検索の索引、判断ログの取り込み） |
| `packages/mcp-trail` | MCP サーバー |
| `packages/code-analysis-core`・`code-analysis-typescript`・`code-analysis-python` | コード解析 |
| `packages/markdown-eval-core` | 逆生成した設計書の採点 |
| `packages/database-core`・`database-viewer`・`vscode-database-extension` | Database 拡張と、その画面 |

共通ライブラリ 9 本（`graph-core`・`ui-core`・`cooccurrence-viewer`・`chart-core`・`spreadsheet-viewer`・`spreadsheet-core`・`process-core`・`vscode-common`・`markdown-catalog`）は、npm の公開版（`@anytime-trial/<名前>`）を固定の版で使う。ソースは [anytime-markdown](https://github.com/anytime-trial/anytime-markdown) の `libs/` にある。`database-core` は、anytime-markdown にある同名パッケージの複製である。片方を直したら、もう片方へ手で反映する。

## 開発

### devcontainer

VS Code でこのフォルダを開き、「Dev Containers: Reopen in Container」を実行する。初回はイメージを作り、`npm ci` まで自動で行う。コンテナの中では、リポジトリは `/anytime-trail` にある。

イメージには Node.js 24、git、gh、Claude Code、Codex、Gemini CLI、Kiro CLI、uv（Serena 用）が入る。

ホストの次のフォルダをコンテナへ渡す。無いフォルダは Docker が root 所有で作るので、起動前に `mkdir -p` で作っておく。

| ホスト | コンテナ | 用途 |
| --- | --- | --- |
| `~/.ssh` | `/home/user/.ssh` | git の push と pull |
| `~/.claude` | `/home/user/.claude` | Claude Code の設定と認証 |
| `~/.codex` | `/home/user/.codex` | Codex の設定と認証 |
| `~/.gemini` | `/home/user/.gemini` | Gemini CLI の設定 |
| `~/.kiro` | `/home/user/.kiro` | Kiro CLI の設定とサインイン |
| `~/Shared` | `/Shared` | 他のリポジトリ（anytime-markdown-docs など） |

`gh` はホストの環境変数 `GH_TOKEN` を使う。値はコンテナの作成時に決まるので、差し替えたら「Dev Containers: Rebuild Container」で作り直す。

Web アプリの開発サーバー（3000 番）は、VS Code がホストへ転送する。

### コマンド

devcontainer を使わない場合、Node.js は `.node-version` の版を使う。

```bash
npm ci
npm test            # 全パッケージの jest
npm run package     # 依存パッケージをビルドし、拡張を webpack する
bash scripts/vscode-extension/build-trail.sh   # VSIX を作り、開いている VS Code へ入れる
```

### Web アプリ

```bash
npm run dev -w @anytime-markdown/trail-web     # 開発サーバー
npm run build -w @anytime-markdown/trail-web   # 本番ビルド
```

| 環境変数 | 用途 |
| --- | --- |
| `SUPABASE_URL`・`SUPABASE_ANON_KEY` | Supabase の接続先と匿名キー（`NEXT_PUBLIC_` 付きでも読む） |
| `TRAIL_API_CACHE_TTL_MS` | API の応答を保持する時間 |
| `DOCS_GITHUB_REPO` | ドキュメントのリポジトリ（`owner/repo`） |
| `DOCS_GITHUB_TOKEN` | `/api/docs-index` が GitHub API を呼ぶためのトークン |
| `TRAIL_EMBED_ALLOWED_ORIGINS` | `/embed` を iframe に入れてよいオリジン。空白で区切る |

### テスト

拡張のテストは `~/.claude` と `~/.vscode-server` への書き込みを禁じている。手元で回すときも、`HOME` を一時フォルダへ向ける。

## ライセンス

MIT
