#!/usr/bin/env node
// 全ターゲットの VSIX を検査する。unzip を使うので Linux で動かす。
//
// 使い方: node scripts/release/verify-vsix.mjs <VSIX のあるフォルダ> [target...]

import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { TARGETS } from './targets.mjs';
import { EXTENSION_BUNDLE, NATIVE_BINDING, findVsixProblems } from './verifyVsix.mjs';

const MAX_BUFFER = 256 * 1024 * 1024;

function unzip(args) {
  return execFileSync('unzip', args, { maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
}

function readVsix(file, target) {
  const entries = unzip(['-Z1', file]).toString('utf8').split('\n').filter(Boolean);
  // 無いファイルは空として渡す。欠落は findVsixProblems が報告する。
  const read = (entry) => (entries.includes(entry) ? unzip(['-p', file, entry]) : Buffer.alloc(0));
  const manifest = read('extension.vsixmanifest').toString('utf8');
  return {
    target,
    manifestTarget: /TargetPlatform="([^"]+)"/.exec(manifest)?.[1] ?? null,
    entries,
    nativeBinding: read(NATIVE_BINDING),
    bundle: read(EXTENSION_BUNDLE).toString('utf8'),
  };
}

function main([dir, ...only]) {
  if (!dir) throw new Error('usage: verify-vsix.mjs <dir> [target...]');
  const unknown = only.filter((t) => !TARGETS.includes(t));
  if (unknown.length > 0) throw new Error(`unknown target: ${unknown.join(', ')}`);

  let failed = false;
  for (const target of only.length > 0 ? only : TARGETS) {
    const file = path.join(dir, `anytime-trail-${target}.vsix`);
    const problems = findVsixProblems(readVsix(file, target));
    for (const problem of problems) console.error(`::error title=verify-vsix::${target}: ${problem}`);
    if (problems.length > 0) failed = true;
    else console.log(`${target}: OK`);
  }
  if (failed) process.exit(1);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`::error title=verify-vsix::${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
