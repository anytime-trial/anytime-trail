#!/usr/bin/env node
// publish-trail ジョブの判定ステップ。入力を集めて判定の関数に渡し、結果を GITHUB_OUTPUT へ書く。
//
// 使い方:
//   node scripts/release/check-publish.mjs tag
//   node scripts/release/check-publish.mjs decide --tag-exists <true|false> [--marketplace-json <file>]
//     [--tag-sha <sha>] [--head-sha <sha>] [--release-exists <true|false>]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { decidePublish, decideRelease, parseMarketplaceVersions, tagNameFor } from './decidePublish.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXTENSION_MANIFEST = path.join(REPO_ROOT, 'packages', 'vscode-trail-extension', 'package.json');

const MESSAGES = {
  'tag-exists': (tag) => `タグ ${tag} が既にあるため、公開しない。`,
  'already-on-marketplace': (tag, version) =>
    `Marketplace に ${version} が既にあるが、タグ ${tag} が無い。公開しない。` +
    '切り出し元から公開済みか、公開後のタグ付けに失敗している。',
  'partially-on-marketplace': (tag, version, missing) =>
    `Marketplace に ${version} の一部のターゲットだけがある（無いもの: ${missing.join(', ')}）。公開しない。` +
    '公開が途中で失敗した実行の、失敗したジョブを再実行する。',
  'new-version': (tag) => `${tag} を公開する。`,
};

const WARN_REASONS = new Set(['already-on-marketplace', 'partially-on-marketplace']);

const DECIDE_OPTIONS = {
  'tag-exists': { type: 'string' },
  'marketplace-json': { type: 'string' },
  'tag-sha': { type: 'string' },
  'head-sha': { type: 'string' },
  'release-exists': { type: 'string' },
};

function readVersion() {
  return JSON.parse(fs.readFileSync(EXTENSION_MANIFEST, 'utf8')).version;
}

function writeOutputs(outputs) {
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`);
  const file = process.env.GITHUB_OUTPUT;
  if (file) fs.appendFileSync(file, `${lines.join('\n')}\n`);
  for (const line of lines) console.log(line);
}

function parseBoolean(name, raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`--${name} must be true or false: ${JSON.stringify(raw)}`);
}

function readMarketplaceVersions(file) {
  if (!file || !fs.existsSync(file)) return null;
  return parseMarketplaceVersions(fs.readFileSync(file, 'utf8'));
}

function decide(args, version, tag) {
  const { values } = parseArgs({ args, options: DECIDE_OPTIONS, strict: true });
  const tagExists = parseBoolean('tag-exists', values['tag-exists']);
  const decision = decidePublish({
    version,
    tagExists,
    published: readMarketplaceVersions(values['marketplace-json']),
  });
  const release = decideRelease({
    publish: decision.publish,
    tagExists,
    tagSha: values['tag-sha'] ?? null,
    headSha: values['head-sha'] ?? '',
    // 省略時は「ある」とみなす。分からないまま Release を作りにいかないためである。
    releaseExists: parseBoolean('release-exists', values['release-exists'] ?? 'true'),
  });

  const message = MESSAGES[decision.reason](tag, version, decision.missingTargets);
  console.log(WARN_REASONS.has(decision.reason) ? `::warning title=publish-trail::${message}` : message);
  if (release && !decision.publish) {
    console.log(`::warning title=publish-trail::タグ ${tag} はあるが GitHub Release が無い。Release だけを作る。`);
  }
  writeOutputs({ publish: decision.publish, reason: decision.reason, release });
}

function main(argv) {
  const [command, ...args] = argv;
  const version = readVersion();
  const tag = tagNameFor(version);

  if (command === 'tag') {
    writeOutputs({ version, tag });
    return;
  }
  if (command !== 'decide') {
    throw new Error(`unknown command: ${JSON.stringify(command)}`);
  }
  decide(args, version, tag);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`::error title=publish-trail::${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
