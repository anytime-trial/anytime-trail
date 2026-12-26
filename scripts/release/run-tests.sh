#!/usr/bin/env bash
# ワークスペースのテストを、使い捨ての HOME で実行する。CI とリリース手順の両方が使う。
#
# 使い方: bash scripts/release/run-tests.sh <trail-server | trail-db | trail-caravan-book | rest | all>
#   rest は、個別に指定できる 3 つを除いた残り全部。
#
# 事前に `npm run build -w @anytime-markdown/vscode-common` が要る。
set -euo pipefail

cd "$(dirname "$0")/../.."
GROUP="${1:?group is required}"

HEAVY="trail-server trail-db trail-caravan-book"
ALL="$(node -p "require('./package.json').workspaces.map((w) => w.replace('packages/', '')).join(' ')")"

case "$GROUP" in
  all) packages="$ALL" ;;
  rest)
    packages=""
    for p in $ALL; do
      case " $HEAVY " in *" $p "*) ;; *) packages="$packages $p" ;; esac
    done
    ;;
  trail-server | trail-db | trail-caravan-book) packages="$GROUP" ;;
  *) echo "unknown group: $GROUP" >&2; exit 2 ;;
esac

# HOME は TMPDIR の外に置く。中に置くと、保護領域への書き込みを止めるガード
# （TrailDatabase.guard）が HOME 配下を安全な場所と判定し、そのテストが落ちる。
SANDBOX="$(mktemp -d /tmp/trail-test.XXXXXX)"
trap 'rm -rf "$SANDBOX"' EXIT
mkdir "$SANDBOX/home" "$SANDBOX/tmp"

for p in $packages; do
  echo "== $p"
  HOME="$SANDBOX/home" TMPDIR="$SANDBOX/tmp" npm test -w "packages/$p" --if-present
done

for dir in .claude .vscode-server; do
  if [ -e "$SANDBOX/home/$dir" ]; then
    echo "::error::Protected-path side effect detected under isolated HOME: $dir" >&2
    find "$SANDBOX/home/$dir" -maxdepth 3 -type f | head -20 >&2
    exit 1
  fi
done
