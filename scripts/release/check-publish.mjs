#!/usr/bin/env node
// release-check ジョブの判定。拡張ごとに、タグ・Marketplace・GitHub Release の状態を集めて判定の関数に渡し、
// 公開する拡張（publish）と Release を作る拡張（release）の一覧を GITHUB_OUTPUT へ書く。
//
// 使い方: node scripts/release/check-publish.mjs
//   環境変数: VSCE_SPEC（必須）、GITHUB_SHA、GH_TOKEN

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { decidePublish, decideRelease, parseMarketplaceVersions, tagNameFor } from './decidePublish.mjs';
import { EXTENSIONS, REPO_ROOT } from './extensions.mjs';

const MESSAGES = {
  'tag-exists': ({ tag }) => `タグ ${tag} が既にあるため、公開しない。`,
  'already-on-marketplace': ({ tag, version }) =>
    `Marketplace に ${version} が既にあるが、タグ ${tag} が無い。公開しない。` +
    '切り出し元から公開済みか、公開後のタグ付けに失敗している。',
  'partially-on-marketplace': ({ version, missingTargets }) =>
    `Marketplace に ${version} の一部のターゲットだけがある（無いもの: ${missingTargets.join(', ')}）。公開しない。` +
    '公開を始めた実行の、失敗したジョブを再実行する。',
  'new-version': ({ tag }) => `${tag} を公開する。`,
};
const WARN_REASONS = new Set(['already-on-marketplace', 'partially-on-marketplace']);

function run(command, args) {
  const result = spawnSync(command, args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
}

/** @returns {string | null} タグが指すコミット。タグが無ければ null */
function remoteTagSha(tag) {
  // ls-remote は一致なしを 2 で返す。それ以外の失敗を「タグなし」と読まない。
  const { status, stdout, stderr } = run('git', ['ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/${tag}`]);
  if (status === 0) return stdout.split(/\s/)[0];
  if (status === 2) return null;
  throw new Error(`git ls-remote failed with status ${status}: ${stderr}`);
}

function marketplaceVersions(id, vsceSpec) {
  const { status, stdout, stderr } = run('npx', ['--yes', vsceSpec, 'show', id, '--json']);
  if (status !== 0) throw new Error(`vsce show ${id} failed with status ${status}: ${stderr}`);
  return parseMarketplaceVersions(stdout);
}

function check(name, { id, dir, tagPrefix }, vsceSpec) {
  const { version } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, dir, 'package.json'), 'utf8'));
  const tag = tagNameFor(tagPrefix, version);
  const tagSha = remoteTagSha(tag);
  const tagExists = tagSha !== null;

  const decision = decidePublish({
    version,
    tagExists,
    published: tagExists ? null : marketplaceVersions(id, vsceSpec),
  });
  const release = decideRelease({
    publish: decision.publish,
    tagExists,
    tagSha,
    headSha: process.env.GITHUB_SHA ?? '',
    // 照会の失敗を「無い」と読んでも、作成が重複で失敗するだけで、公開には影響しない。
    releaseExists: tagExists && run('gh', ['release', 'view', tag]).status === 0,
  });

  const message = MESSAGES[decision.reason]({ tag, version, missingTargets: decision.missingTargets });
  console.log(WARN_REASONS.has(decision.reason) ? `::warning title=release-check::${message}` : message);
  if (release && !decision.publish) {
    console.log(`::warning title=release-check::タグ ${tag} はあるが GitHub Release が無い。Release だけを作る。`);
  }
  console.log(`${name}: publish=${decision.publish} reason=${decision.reason} release=${release}`);
  return { name, publish: decision.publish, release };
}

function main() {
  const vsceSpec = process.env.VSCE_SPEC;
  if (!vsceSpec) throw new Error('VSCE_SPEC is required');
  const results = Object.entries(EXTENSIONS).map(([name, extension]) => check(name, extension, vsceSpec));
  const names = (key) => JSON.stringify(results.filter((r) => r[key]).map((r) => r.name));
  const lines = [`publish=${names('publish')}`, `release=${names('release')}`];
  for (const line of lines) console.log(line);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
}

try {
  main();
} catch (error) {
  console.error(`::error title=release-check::${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
