# CLAUDE.md（anytime-trail プロジェクト固有）

更新日: 2026-12-26

> 汎用の作業スタイル・Git・サブエージェント・応答ルールは `~/.claude/CLAUDE.md`（global）、ツール中立規約（リポジトリ構成・モノレポ・検証コマンド・Git 基本）は `AGENTS.md`（重複時はそちらが優先）。本ファイルは Claude 固有の補足のみ。

@AGENTS.md

## ドキュメント保存先（docsRoot）

- docsRoot: /Shared/anytime-markdown-docs
- spec / proposal / plan / report は docsRoot 配下へ出力する（コード repo 内に置かない）。レビューの指摘はタスクの log.md に書く。
- スキル・ドキュメント内の `<docsRoot>` は本節の値に読み替える。スキル本文へ絶対パスを直接書かない。`anytime-dev-cycle` の preflight.cjs は本節の `- docsRoot:` 行を自動解決する。

## What 承認

- What 承認は人へ聞く。本リポジトリには mcp-trail のソースがあるが `.mcp.json` の登録が無く、ドクトリン接地判断による代行は成立しない。
- 結果はタスクの log.md に `承認` として追記する。書式は `<docsRoot>/guideline/document-definition/judgment-log.ja.md` §4 にある。

## 並行セッション検知（airspace）

- 台帳は `<git-common-dir>/anytime/claims/*.json`。全 worktree で共有。1 セッション 1 ファイルで `sessionId` / `pid` / `starttime` / `worktree` / `branch` / `updatedAt` を持つ。
- 生存判定は `updatedAt` でなくプロセス実在（`/proc/<pid>` 実在・`comm` が claude・非ゾンビ・`starttime` 一致の 4 条件）。`updatedAt` が古くてもプロセスが生きていれば衝突相手。
- 判定単位は worktree。worktree 作成・長時間タスク前に `claims/` を確認し、自分以外の生存クレームが同一 worktree を保持していれば相手の終了を待つか `git worktree add` で分離する。
- Bash ゲートは破壊的 git を分類し、他者の生存クレームがある対象への作業ツリー破棄系は deny、それ以外は warn。`git worktree remove` は保持者がいれば deny。脱出口はコマンド行の `ANYTIME_AIRSPACE=off`（ユーザー確認済みの場合のみ）。
- `/clear` は `sessionId` だけを変え pid は生きるため、単独作業でも自分の旧クレームと衝突して永久 deny になり得る。その場合は旧クレームファイルの削除を検討する。

## 開発基本スキル

- 開発指示（実装・修正・リファクタ・一気通貫、Codex への委譲、サブエージェント回転）は `anytime-dev-cycle` スキル（`.claude/skills/anytime-dev-cycle/`）を基本として実行する。入口 3 モード・工程ルート・ゲートは同スキルを参照する。
- 本編の前に、毎回プリフライト（`node .claude/skills/anytime-dev-cycle/preflight.cjs --if-needed`）を実行する。環境の検査は初回とスキル更新後だけ行い、並行セッションは毎回調べる。
- `.claude/skills/` に `anytime-dev-cycle` が無ければ、VS Code で本リポジトリを開いて anytime-agent 拡張に配置させる。

<!-- anytime-agent:dev-cycle-guidance v3 -->
## 開発基本スキル（anytime-agent 拡張が管理・手動編集しない）

- 開発指示（実装・修正・リファクタ・一気通貫、Codex への委譲、サブエージェント回転）は `anytime-dev-cycle` スキル（`.claude/skills/anytime-dev-cycle/`）を基本として実行する。入口 3 モード・工程ルート・ゲートは同スキルを参照する。
- 本編の前に、毎回プリフライト（`node .claude/skills/anytime-dev-cycle/preflight.cjs --if-needed`）を実行する。環境の検査は初回とスキル更新後だけ行い、並行セッションは毎回調べる。
<!-- /anytime-agent:dev-cycle-guidance -->
