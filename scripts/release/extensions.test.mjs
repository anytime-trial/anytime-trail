import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { EXTENSIONS, REPO_ROOT, TARGETS } from './extensions.mjs';

const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');
const ci = read('.github/workflows/ci.yml');

test('ci.yml の build ジョブは、EXTENSIONS と TARGETS のすべてを作る', () => {
  const targets = [...ci.matchAll(/^\s+- \{ name: ([\w-]+), os:/gm)].map((m) => m[1]);
  assert.deepEqual(targets.sort(), [...TARGETS].sort());
  const extensions = /^\s+extension: \[([^\]]+)\]/m.exec(ci)?.[1].split(',').map((e) => e.trim());
  assert.deepEqual(extensions?.sort(), Object.keys(EXTENSIONS).sort());
});

test('EXTENSIONS の id は、拡張の package.json と一致する', () => {
  for (const { id, dir } of Object.values(EXTENSIONS)) {
    const manifest = JSON.parse(read(`${dir}/package.json`));
    assert.equal(id, `${manifest.publisher}.${manifest.name}`);
  }
});

test('Trail は migration を全件必要とする', () => {
  const sql = EXTENSIONS.trail.requiredFiles().filter((f) => f.endsWith('.sql'));
  assert.ok(sql.includes('dist/001_initial.sql'));
  assert.ok(sql.length > 1);
});

test('ci.yml とローカルのビルドスクリプトは、同じ版の vsce を使う', () => {
  const pattern = /@vscode\/vsce@(\d+\.\d+\.\d+)/;
  const expected = pattern.exec(ci)?.[1];
  assert.ok(expected);
  for (const name of Object.keys(EXTENSIONS)) {
    assert.equal(pattern.exec(read(`scripts/vscode-extension/build-${name}.sh`))?.[1], expected, name);
  }
});
