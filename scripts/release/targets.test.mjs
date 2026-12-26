import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { TARGETS } from './targets.mjs';

const read = (relative) => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

test('ci.yml の build ジョブは TARGETS と同じターゲットを作る', () => {
  const targets = [...read('.github/workflows/ci.yml').matchAll(/^\s+- \{ target: ([\w-]+),/gm)].map((m) => m[1]);
  assert.deepEqual(targets.sort(), [...TARGETS].sort());
});

test('ci.yml と build-trail.sh は同じ版の vsce を使う', () => {
  const pattern = /@vscode\/vsce@(\d+\.\d+\.\d+)/;
  const ci = pattern.exec(read('.github/workflows/ci.yml'))?.[1];
  assert.ok(ci);
  assert.equal(pattern.exec(read('scripts/vscode-extension/build-trail.sh'))?.[1], ci);
});
