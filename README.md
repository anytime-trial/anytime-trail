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
| 共有 10 パッケージ | `graph-core`・`ui-core`・`cooccurrence-viewer`・`chart-core`・`spreadsheet-viewer`・`spreadsheet-core`・`database-core`・`process-core`・`vscode-common`・`markdown-catalog` |

共有 10 パッケージは、[anytime-markdown](https://github.com/anytime-trial/anytime-markdown) にある同名パッケージの複製である。片方を直したら、もう片方へ手で反映する。`process-core` と `vscode-common` は [anytime-agent](https://github.com/anytime-trial/anytime-agent) にも複製がある。

## 開発

Node.js は `.node-version` の版を使う。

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
