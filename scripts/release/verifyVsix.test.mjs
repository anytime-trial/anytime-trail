import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EXTENSIONS } from './extensions.mjs';
import { binaryTarget, findVsixProblems, mismatchedFileUrls } from './verifyVsix.mjs';

const REQUIRED_FILES = EXTENSIONS.trail.requiredFiles();
const ENTRIES = REQUIRED_FILES.map((f) => `extension/${f}`);

function elf(machine) {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(0x7f454c46, 0);
  b.writeUInt16LE(machine, 18);
  return b;
}

function pe(machine) {
  const b = Buffer.alloc(256);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(0x80, 0x3c);
  b.write('PE\0\0', 0x80, 'latin1');
  b.writeUInt16LE(machine, 0x84);
  return b;
}

const LINUX_URL = 'require("file:///home/runner/work/x/web-tree-sitter.js")';
const WINDOWS_URL = 'require("file:///D:/a/x/web-tree-sitter.js")';

const good = (overrides = {}) => ({
  requiredFiles: REQUIRED_FILES,
  target: 'linux-x64',
  manifestTarget: 'linux-x64',
  entries: ENTRIES,
  nativeBinding: elf(0x3e),
  bundle: LINUX_URL,
  ...overrides,
});

test('binaryTarget: ELF と PE のヘッダーからターゲットを求める', () => {
  assert.equal(binaryTarget(elf(0x3e)), 'linux-x64');
  assert.equal(binaryTarget(elf(0xb7)), 'linux-arm64');
  assert.equal(binaryTarget(pe(0x8664)), 'win32-x64');
  assert.equal(binaryTarget(pe(0xaa64)), 'win32-arm64');
});

test('binaryTarget: 読み取れないものは null を返す', () => {
  assert.equal(binaryTarget(Buffer.alloc(0)), null);
  assert.equal(binaryTarget(Buffer.from('not a binary, but long enough to have a header in it, really')), null);
  assert.equal(binaryTarget(elf(0x28)), null);
  assert.equal(binaryTarget(pe(0x8664).subarray(0, 0x50)), null);
});

test('mismatchedFileUrls: ドライブ名の有無をターゲットと照合する', () => {
  assert.deepEqual(mismatchedFileUrls(LINUX_URL, 'linux-x64'), []);
  assert.deepEqual(mismatchedFileUrls(WINDOWS_URL, 'win32-x64'), []);
  assert.equal(mismatchedFileUrls(LINUX_URL, 'win32-x64').length, 1);
  assert.equal(mismatchedFileUrls(WINDOWS_URL, 'linux-arm64').length, 1);
});

test('mismatchedFileUrls: パスの続かない file:/// は対象にしない', () => {
  assert.deepEqual(mismatchedFileUrls('x.startsWith("file:///")', 'win32-x64'), []);
});

test('findVsixProblems: 問題が無ければ空を返す', () => {
  assert.deepEqual(findVsixProblems(good()), []);
  const windows = { target: 'win32-arm64', manifestTarget: 'win32-arm64', nativeBinding: pe(0xaa64), bundle: WINDOWS_URL };
  assert.deepEqual(findVsixProblems(good(windows)), []);
});

test('findVsixProblems: 必要なファイルの欠落を報告する', () => {
  for (const file of REQUIRED_FILES) {
    const problems = findVsixProblems(good({ entries: ENTRIES.filter((f) => f !== `extension/${file}`) }));
    assert.deepEqual(problems, [`missing: ${file}`]);
  }
});

test('findVsixProblems: 含めないファイルを報告する', () => {
  for (const file of ['extension/src/extension.ts', 'extension/coverage/index.html', 'extension/dist/extension.js.map']) {
    assert.deepEqual(findVsixProblems(good({ entries: [...ENTRIES, file] })), [`must not be included: ${file}`]);
  }
});

test('findVsixProblems: 別のターゲット向けの native binding・manifest・ビルド環境を報告する', () => {
  assert.match(findVsixProblems(good({ nativeBinding: elf(0xb7) })).join(), /linux-arm64, expected linux-x64/);
  assert.match(findVsixProblems(good({ manifestTarget: null })).join(), /manifest target is null/);
  assert.match(findVsixProblems(good({ bundle: WINDOWS_URL })).join(), /built on another platform/);
});
