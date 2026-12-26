// 公開する拡張とターゲット。ci.yml の build ジョブの matrix と同じにする（extensions.test.mjs が照合する）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const TARGETS = Object.freeze(['linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64']);

const NATIVE_RUNTIME = [
  'dist/extension.js',
  'dist/node_modules/better-sqlite3/package.json',
  'dist/node_modules/better-sqlite3/build/Release/better_sqlite3.node',
  'dist/node_modules/bindings/package.json',
  'dist/node_modules/file-uri-to-path/package.json',
  'package.nls.json',
  'package.nls.ja.json',
  'THIRD-PARTY-NOTICES.md',
];

// 実行時に全件を番号順に読むので、1 つでも欠けると DB の初期化か更新が失敗する。
function migrationFiles() {
  const dir = path.join(REPO_ROOT, 'packages/trail-caravan-book/src/db/migrations');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => `dist/${f}`);
}

/**
 * tagPrefix: タグは `<tagPrefix><version>`。
 * requiredFiles: 実行時に使うファイル。除外パターンの書き間違いで落ちたら、VSIX の検査で止める。
 */
export const EXTENSIONS = Object.freeze({
  trail: {
    id: 'anytime-trial.anytime-trail',
    dir: 'packages/vscode-trail-extension',
    tagPrefix: 'trail-v',
    requiredFiles: () => [
      ...NATIVE_RUNTIME,
      'dist/trail-daemon.js',
      'dist/analyze-child.js',
      'dist/mcp-trail-server.js',
      'dist/trailstandalone.js',
      'dist/wasm/tree-sitter-python.wasm',
      'dist/wasm/web-tree-sitter.wasm',
      'skills/manifest.json',
      ...migrationFiles(),
    ],
  },
  database: {
    id: 'anytime-trial.anytime-database',
    dir: 'packages/vscode-database-extension',
    tagPrefix: 'database-v',
    requiredFiles: () => [...NATIVE_RUNTIME, 'dist/webview.js', 'l10n/bundle.l10n.ja.json'],
  },
});
