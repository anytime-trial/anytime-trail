---
name: production-release
description: Anytime Trail 拡張と Anytime Database 拡張の本番リリース手順。「リリース」「本番リリース」「拡張機能をリリース」「Marketplace に公開」「バージョンを上げてリリース」などの指示で使用する。VSIX を手元で作るだけの依頼には使わない（`scripts/vscode-extension/build-trail.sh`・`build-database.sh` で足りる）。
---

# Anytime Trail・Anytime Database 本番リリース

更新日: 2026-12-26

Anytime Trail（`anytime-trial.anytime-trail`）と Anytime Database（`anytime-trial.anytime-database`）を Marketplace へ公開する手順。両方でも片方でもよい。公開は `main` への push で CI（`.github/workflows/ci.yml` の `publish`）が行う。設計書は `<docsRoot>/spec/31.trail/01.vscode-trail-extension/release-pipeline.ja.md`。

以下の `<ext>` は `trail` か `database`、`<versions>` は出す拡張と版を並べたもの（例: `trail-v2.4.0-database-v0.4.0`）とする。両方を出すときは、版上げからマージまでを 1 回で行う。

## 実行モデル

- メインの既定モデルで実施する。高コストのモデルへ切り替わっていれば、既定へ戻してから始める。作業の中心はコマンド実行と結果の突合で、モデルを上げても検出力は変わらない。
- 失敗の調査など判断が要る局面で、effort を一時的に上げてよい。
- 「リリースして」「公開して」と明示した指示を、本手順の push（段 8）と PR のマージ（段 9）の承認とみなす。VSIX の作成や版上げだけの依頼、スキルの起動そのものは承認にならない。他の push・破壊的操作にも及ばない。
- 段 8 の push の前に、ブランチ・版・コミットの SHA を人へ示す。

## 手順

### 段 1: 事前確認

```bash
git branch --show-current   # develop であること
git status                  # 未コミットの変更が無いこと
git fetch origin main       # main は GitHub 上のマージで進む。以降は origin/main を基準にする
git pull origin develop     # 最新にする（origin に develop が無ければ段 8 の push で作られる）
git switch -c feature/release-<versions>   # 版と CHANGELOG はこの作業ブランチで直す
```

- 永続ブランチへ直接コミットしない。版上げも例外ではなく、ゲートの脱出口（`ANYTIME_ALLOW_PERSISTENT_BRANCH_COMMIT`）は使わない。
- 未コミットの変更があれば、コミット・退避・破棄のどれにするかを人へ聞く。
- **切り出し元の版を確かめる。** anytime-markdown に拡張と公開ジョブが残っている間は、両方で別々に版を上げない。

  ```bash
  gh api repos/anytime-trial/anytime-markdown --jq .full_name   # 読めることを先に確かめる
  for ref in develop master; do
    for ext in trail database; do
      echo "== $ref $ext"
      gh api "repos/anytime-trial/anytime-markdown/contents/packages/vscode-$ext-extension/package.json?ref=$ref" \
        -H "Accept: application/vnd.github.raw" | grep '"version"'
    done
  done
  ```

  リポジトリを読めたうえでの 404 は、切り出し元から除かれたことを示す。残っていれば、その旨を人へ報告する。本リポジトリより新しい版が返ったら止める。

### 段 2: バージョン更新

公開の判定は、拡張の `package.json` の `version` で行う（タグ `<ext>-v<version>`）。出さない拡張の版は変えない。版を上げたことが公開の合図なので、前回の公開に失敗した版が残っていると、その拡張も一緒に公開される。段 8 の前に次を実行し、`publish=` が出す拡張だけであることを確かめる。

```bash
VSCE_SPEC=@vscode/vsce@4.1.1 GITHUB_SHA="$(git rev-parse HEAD)" node scripts/release/check-publish.mjs
```

| 拡張 | 同期セット（同じ版にする） |
| --- | --- |
| trail | `package.json`（root）、`packages/vscode-trail-extension`、`packages/trail-activity` |
| database | `packages/vscode-database-extension`、`packages/database-core`、`packages/database-viewer` |

- ほかのパッケージは独立した版なので上げない。webpack が同梱する。
- `database-core` は anytime-markdown にも複製がある。版を上げたら、未反映であることを完了報告に書く。
- 版は `x.y.z` の形にする。prerelease（`-beta.1` など）は判定スクリプトが拒む。
- 同期セットの `package.json` を手で直したあと、`npm install --package-lock-only --ignore-scripts` で `package-lock.json` を合わせる。差分が版の行だけであることを `git diff package-lock.json` で確かめる。依存の版が動いたら止めて、人へ聞く（パッケージの更新は都度承認）。
- 同梱スキルを直していれば、`packages/vscode-trail-extension/skills/manifest.json` の版が上がっていることを確かめる。上がっていないスキルは、導入済みの環境で置き換わらない。

### 段 3: CHANGELOG 更新

出す拡張ごとに、次を同時に直す。

- 拡張の `CHANGELOG.md`（英語）と `CHANGELOG.ja.md`（日本語）
- 同期セットのほかのパッケージの `CHANGELOG.md` と `CHANGELOG.ja.md`

- `## [Unreleased]` の下の項目を `## [x.y.z] - YYYY-MM-DD` の節へ移し、`## [Unreleased]` は空で残す。
- 節の見出しは、英語が Added / Changed / Fixed / Removed / Security、日本語が 追加 / 変更 / 修正 / 削除 / セキュリティ。
- `git log origin/main..develop --oneline` と突き合わせ、利用者に見える変更の書き漏れを足す。内容を人に確認してもらう。

### 段 4: セキュリティ監査

```bash
npm audit --audit-level=high
```

critical / high があれば、該当パッケージの更新を人に承認してもらってから直す。直したら段 5 をやり直す。

### 段 5: テスト・ビルド検証

`run-tests.sh` は、使い捨ての `HOME` で全ワークスペースのテストを流し、保護領域への副作用も確かめる。CI と同じ 4 グループを並列で流す。

```bash
(
  npm run test:release || exit 1
  npm run build -w @anytime-markdown/vscode-common || exit 1
  logs="$(mktemp -d)"
  pids=()
  for group in trail-server trail-db trail-caravan-book rest; do
    bash scripts/release/run-tests.sh "$group" > "$logs/$group.log" 2>&1 &
    pids+=("$!")
  done
  failed=0
  for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
  echo "logs: $logs"
  [ "$failed" = 0 ] || { grep -HE '^FAIL|^  ● |::error' "$logs"/*.log; exit 1; }
  npm run package || exit 1
  node scripts/vscode-extension/_build-workspace-deps.mjs packages/vscode-database-extension || exit 1
  npm run package -w anytime-database || exit 1
)
echo "exit=$?"   # 0 以外なら段 6 へ進まない
```

- テストとビルドを同時に流さない。ビルドは `node_modules` の `better-sqlite3` の native binding を一時的に差し替えるので、テストが落ちる。
- 時間切れで落ちたテストは、`bash scripts/release/run-tests.sh <グループ>` で単独で流し直す。単独でも落ちたら不具合として扱う。
- `npm run package` が segfault（exit 139）で落ちたら、もう一度実行する。Node 24 の webpack の不定期な不具合である。
- 型検査は ts-jest だけが行う。テストを省いてビルドだけで済ませない。
- 失敗したら原因を直す。テストを書き換えて通さない。

### 段 5.5: テスト仕様書の内容確認

対象は、段 3 で CHANGELOG の「追加」（Added）に書いた項目とする。1 項目を 1 つの新機能として数える。自動テストで確かめる振る舞いを持たない項目（スキルの文書だけの追加など）は除き、除いた項目を報告する。対象が 0 件なら「新機能なし」と報告して段 6 へ進む。

1. 新機能ごとに、テスト仕様書を `anytime-doc-authoring` §7 の手順で作る。同じ対象の仕様書があれば更新する。
2. 仕様書のパスと要確認点を人へ示し、自動テストの内容が仕様の意図に合っているかを AskUserQuestion で聞く。結果が全件 PASS でも省かない。
3. 合格なら、`git -C <docsRoot>` で仕様書だけをファイル名を指定してコミットし、SHA を控える。
4. リリースのタスク（`<docsRoot>/records/tasks/TASK-<YYYYMMDD>-trail-production-release/log.md`）に追記してコミットする。

   ```markdown
   - 決定: <機能> のテスト内容は合格（人）。理由: <人が確かめた内容>。テスト仕様書: <パス>@<手順 3 の SHA>、テストの基準: <sourceCommit>
   ```

5. 不合格なら段 6 へ進まない。`git worktree add` で分けた作業ブランチで直し、`develop` へマージして段 5 からやり直す。

### 段 6・7: VSIX の作成と手元への導入

出す拡張のスクリプトを実行する。

```bash
bash scripts/vscode-extension/build-trail.sh
bash scripts/vscode-extension/build-database.sh
```

`scripts/vscode-extension/dist/` に VSIX ができ、手元の VS Code へ入る。手元の環境向けの 1 本だけで、公開されるのは CI が作る 4 本（`linux-x64`・`linux-arm64`・`win32-x64`・`win32-arm64`）である。

- CLI は `@vscode/vsce` を exact 固定で呼ぶ。別名の `vsce` は凍結された非推奨パッケージで、公開がタイムアウトする。
- 版の正は `ci.yml` の `env.VSCE_SPEC`。`build-trail.sh`・`build-database.sh` の既定値と同じにする。上げるときは全部を同時に直す（食い違いは `npm run test:release` が見つける）。

### 段 8: コミット・マージ・push

```bash
cd "$(git rev-parse --show-toplevel)"
git branch --show-current     # feature/release-<versions> であること
git status --porcelain
git add package-lock.json <同期セットの package.json と CHANGELOG をファイル名で>
git diff --cached --stat      # 版と CHANGELOG のファイルだけであること
git diff --cached             # 依存の版の変更や、無関係な項目が混ざっていないこと
git commit -m "release: trail v<version> / database v<version>"   # 出す拡張だけを書く
# ここでマージ前レビュー（pr-review-toolkit:code-reviewer）を行い、error / warn を直す
git switch develop
git merge --no-ff feature/release-<versions>
git branch -d feature/release-<versions>
git rev-parse HEAD            # この SHA を控える。以降の <release-sha> に書き込む
git push origin develop
```

- `<release-sha>` は変数にせず、値をそのまま書く。コマンドの呼び出しをまたぐと変数は消え、空の値では `gh` の絞り込みと照合が黙って外れるためである。
- マージ前レビューは省かない。版の食い違いと CHANGELOG の英日の差を見てもらう。
- 身に覚えのない変更が `git status` に出たら、コミットせず止めて確認する。
- push が拒まれたら `git pull --no-rebase origin develop` で取り込み、段 5 をやり直す。通ったら `git rev-parse HEAD` で `<release-sha>` を取り直し、push する。版上げのコミットは済んでいるので、作業ブランチは作り直さない。

### 段 8.5: CI 検証ゲート

```bash
gh run list --commit <release-sha> --event push
gh run watch <run-id> --exit-status
```

- `--commit` で絞るのは、直近の 1 件が今回の push の実行とは限らないためである。0 件なら登録を待って取り直す。

失敗したら、`develop` から切った作業ブランチで直して `develop` へマージし、**段 5 からやり直す**。通ったら `<release-sha>` を取り直して push する。

**ループバックルール**: 段 5 を通ったあと、段 9 のマージまでにコードを直したら、規模に関わらず段 5 へ戻る。

### 段 9: PR 作成・マージ

```bash
gh pr create --base main --head develop --title "release: trail v<version> / database v<version>" --body "リリース"
gh pr checks <番号> --watch
gh pr merge <番号> --merge --match-head-commit <release-sha>
```

- `--match-head-commit` は、検証した後で `develop` に別の変更が入っていたらマージを拒む。拒まれたら段 5 からやり直す。
- `main` 向け PR の CI は `npm audit` も回す。全部通ってからマージする。
- squash と rebase は使わない。`develop` と `main` の履歴が分かれ、次の PR が競合する。
- 競合したら、`git fetch origin main` のあと、`develop` から切った作業ブランチで `git merge origin/main` して解決する。`develop` へマージし、段 5 からやり直す。`<release-sha>` も取り直す。

マージ後、`main` への push で CI が次を行う。

1. テスト（`check`・`test`）、VSIX の作成（`build`）、中身の検査（`verify-vsix`）
2. 公開する拡張の判定（`release-check`。`scripts/release/check-publish.mjs`）
3. 拡張ごとに、Marketplace へ 4 本を順に公開（`publish`）
4. 拡張ごとに、タグ `<ext>-v<version>` と GitHub Release の作成（`release`。4 本を添付）

### 段 10: 公開確認

```bash
gh pr view <番号> --json mergeCommit --jq .mergeCommit.oid
gh run list --commit <上の SHA> --event push
gh run view <run-id> --log | grep "reason="
git ls-remote --tags origin "<ext>-v<version>"
gh release view "<ext>-v<version>"
npx @vscode/vsce@4.1.1 show anytime-trial.anytime-<ext> --json \
  | node -e 'const v=JSON.parse(require("fs").readFileSync(0,"utf8")).versions;console.log(v.slice(0,4).map(x=>x.version+" "+x.targetPlatform).join("\n"))'
```

新しい版が 4 ターゲットともあることを確かめる。公開の受理から一覧に出るまで数分かかる。

判定の結果（`reason`）の読み方:

| `reason` | 意味 | 対処 |
| --- | --- | --- |
| `new-version` | 公開した | タグと Marketplace の版を確かめる |
| `tag-exists` | このリポジトリから公開済み | 版を上げ忘れていないかを確かめる |
| `already-on-marketplace` | Marketplace に同じ版があるが、タグが無い | 下の「公開済みでタグが無い」 |
| `partially-on-marketplace` | 同じ版が一部のターゲットだけにある | 下の「一部のターゲットだけ公開された」 |

## 失敗時の復旧

`gh run rerun` は、このリポジトリのトークンでは拒まれることがある。その場合は、人が GitHub の画面で Re-run failed jobs を押す。

| 状況 | 対処 |
| --- | --- |
| 公開のステップが認証で失敗 | Trusted Publishing のポリシーが無いか、値が合っていない。下の「Trusted Publishing のポリシー」の 4 項目と突き合わせ、人が直してから、失敗したジョブを再実行する。`main` の VSIX は 30 日残る。過ぎていて、まだ 1 本も公開していなければ、全ジョブを再実行する |
| 一部のターゲットだけ公開された、または公開のステップが途中で失敗 | **その版を公開し始めた実行**の、失敗したジョブを再実行する。残りのターゲットだけを公開する。ほかの実行は、1 本目が「already exists」で失敗し、先へ進まない |
| 1 本目が「already exists」で失敗し、公開を始めた実行も再実行できない（1 本目の直後に `Leave the mark` が失敗した、VSIX の保存期限が切れた） | 版を上げて、4 ターゲットをそろえて出し直す |
| `build` が segfault（exit 139）で失敗 | Node 24 の webpack の不定期な不具合。3 回まで自動で試している。それでも落ちたら、失敗したジョブを再実行する |
| `verify-vsix` が失敗 | 表示された項目を直す。検査の内容は `scripts/release/verifyVsix.mjs` と `extensions.mjs` にある |
| `test` が時間切れで失敗 | 遅いランナーで落ちるテストがある。再実行して、続くようならテストを直す |
| タグはできたが GitHub Release が無い | 失敗したジョブを再実行する。タグがそのコミットを指していれば、Release だけを作る（`release=true`） |
| 判定のステップが失敗（Marketplace の照会） | 時間を置いて再実行する。照会できないまま公開しない作りである |
| 公開済みでタグが無い（`release` ジョブが失敗した） | 失敗したジョブを再実行する。タグと Release を作る。判定の結果は元の実行のものが使われる |
| 公開済みでタグが無く、再実行もできない | 公開されたコミットを確かめたうえで、人の承認を得てタグと Release を手で作る: `git tag <ext>-v<version> <コミット>` → `git push origin refs/tags/<ext>-v<version>` → `gh release create <ext>-v<version> <4 本の vsix> --generate-notes --verify-tag` |
| 公開前に CI が失敗 | `develop` から切った作業ブランチで直して `develop` へマージし、段 5 からやり直す。版は上げ直さない |
| 公開後に不具合が分かった | 作業ブランチで直して `develop` へマージし、パッチの版を上げて出し直す。急ぐときは、人が Marketplace の管理画面で該当の版を取り下げる |

再実行は、その実行が始まったときのワークフロー定義で動く。`ci.yml` の公開の手順を直した後は、古い実行を再実行しても直らない。直した `develop` を `main` へマージし直す。

手元からは公開しない。Trusted Publishing は GitHub Actions の中でしか使えず、PAT は 2027-01-27 に廃止されるためである。CI を直せないときは、止めて人へ報告する。

## Trusted Publishing のポリシー（人が行う）

Marketplace への認証は、GitHub Actions の OIDC で行う（`vsce publish --oidc`）。PAT とシークレットは要らない。https://marketplace.visualstudio.com/manage で publisher `anytime-trial` を開き、「Trusted Publishing」に次のポリシーがあることを確かめる。2 つの拡張で共用する。

| 項目 | 値 |
| --- | --- |
| Repository owner | `anytime-trial` |
| Repository | `anytime-trail` |
| Workflow | `ci.yml` |
| Environment | 空 |

- 値は完全一致で照合される。`ci.yml` の名前を変えるか、公開ジョブに environment を付けたら、ポリシーも作り直す。
- `@vscode/vsce` は 4.0.0 以上、Node.js は 22 以上が要る。

## 完了確認

```plaintext
[ ] 切り出し元（anytime-markdown）の両拡張の版が、本リポジトリより新しくない
[ ] 同期セットの package.json と package-lock.json の版がそろっている
[ ] CHANGELOG（拡張と同期セットの各パッケージの英日）を更新した
[ ] npm audit で critical / high なし
[ ] npm run test:release と全ワークスペースのテストが通過（HOME は一時フォルダ）
[ ] 両拡張のビルドが通過
[ ] 新機能のテスト仕様書を人が確認し、docsRoot にコミットした（新機能が無ければ対象外）
[ ] VSIX を作り、手元の VS Code へ入れた
[ ] release コミットを作業ブランチで作って develop へマージ・push し、その SHA の CI が通過
[ ] develop → main の PR を、検証した SHA のままマージした
[ ] main の CI が成功し、reason=new-version で公開された（認証は Trusted Publishing）
[ ] タグ <ext>-v<version> と GitHub Release（VSIX 4 本）があり、Marketplace に 4 ターゲットともある
[ ] 完了を log.md に書き、共有 10 パッケージの未反映があれば報告した
```
