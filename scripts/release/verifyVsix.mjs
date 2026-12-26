// VSIX の中身の検査（純粋関数）。
// 設計書: <docsRoot>/spec/31.trail/01.vscode-trail-extension/release-pipeline.ja.md §4.1

export const NATIVE_BINDING = 'extension/dist/node_modules/better-sqlite3/build/Release/better_sqlite3.node';
export const EXTENSION_BUNDLE = 'extension/dist/extension.js';

// 実行時に使うファイル。除外パターンの書き間違いで落ちたら止める。
export const REQUIRED_FILES = Object.freeze([
  EXTENSION_BUNDLE,
  NATIVE_BINDING,
  'extension/dist/trail-daemon.js',
  'extension/dist/analyze-child.js',
  'extension/dist/mcp-trail-server.js',
  'extension/dist/trailstandalone.js',
  'extension/dist/001_initial.sql',
  'extension/dist/wasm/tree-sitter-python.wasm',
  'extension/dist/wasm/web-tree-sitter.wasm',
  'extension/dist/node_modules/better-sqlite3/package.json',
  'extension/dist/node_modules/bindings/package.json',
  'extension/dist/node_modules/file-uri-to-path/package.json',
  'extension/skills/manifest.json',
  'extension/THIRD-PARTY-NOTICES.md',
]);

const FORBIDDEN_PATTERNS = [/^extension\/src\//, /^extension\/coverage\//, /^extension\/prebuilt-vscode\//, /\.map$/];

const ELF_MACHINES = new Map([
  [0x3e, 'x64'],
  [0xb7, 'arm64'],
]);
const PE_MACHINES = new Map([
  [0x8664, 'x64'],
  [0xaa64, 'arm64'],
]);

/**
 * 実行ファイルのヘッダーから、対応するプラットフォームと CPU を求める。
 * @param {Buffer} binary
 * @returns {string | null} `linux-x64` など。読み取れなければ null
 */
export function binaryTarget(binary) {
  if (binary.length >= 20 && binary.readUInt32BE(0) === 0x7f454c46) {
    const arch = ELF_MACHINES.get(binary.readUInt16LE(18));
    return arch ? `linux-${arch}` : null;
  }
  if (binary.length >= 0x40 && binary.toString('latin1', 0, 2) === 'MZ') {
    const pe = binary.readUInt32LE(0x3c);
    if (pe + 6 > binary.length || binary.toString('latin1', pe, pe + 4) !== 'PE\0\0') return null;
    const arch = PE_MACHINES.get(binary.readUInt16LE(pe + 4));
    return arch ? `win32-${arch}` : null;
  }
  return null;
}

/**
 * webpack がビルド時の絶対パスを `file:///…` の形で焼き込む。Linux で作ったパスにはドライブ名が無く、
 * Windows では ERR_INVALID_FILE_URL_PATH になる。そのため win32 用は Windows で作る必要がある。
 * @param {string} bundle
 * @param {string} target
 * @returns {string[]} ターゲットに合わないパス
 */
export function mismatchedFileUrls(bundle, target) {
  const urls = bundle.match(/file:\/\/\/[^"'`\s)]+/g) ?? [];
  const wantsDrive = target.startsWith('win32-');
  return [...new Set(urls)].filter((url) => /^file:\/\/\/[A-Za-z]:\//.test(url) !== wantsDrive);
}

/**
 * @param {{ target: string, manifestTarget: string | null, entries: string[], nativeBinding: Buffer, bundle: string }} vsix
 * @returns {string[]} 問題の一覧。空なら合格
 */
export function findVsixProblems({ target, manifestTarget, entries, nativeBinding, bundle }) {
  const present = new Set(entries);
  const problems = REQUIRED_FILES.filter((f) => !present.has(f)).map((f) => `missing: ${f}`);
  for (const entry of entries) {
    if (FORBIDDEN_PATTERNS.some((p) => p.test(entry))) problems.push(`must not be included: ${entry}`);
  }
  if (manifestTarget !== target) problems.push(`manifest target is ${manifestTarget}, expected ${target}`);
  const actual = binaryTarget(nativeBinding);
  if (actual !== target) problems.push(`native binding is for ${actual}, expected ${target}`);
  for (const url of mismatchedFileUrls(bundle, target)) problems.push(`built on another platform: ${url}`);
  return problems;
}
