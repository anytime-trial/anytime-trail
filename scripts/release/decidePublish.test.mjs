import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decidePublish, decideRelease, parseMarketplaceVersions, tagNameFor } from './decidePublish.mjs';
import { TARGETS } from './extensions.mjs';

test('tagNameFor: 版から trail-v 接頭辞のタグ名を作る', () => {
  assert.equal(tagNameFor('trail-v', '2.3.1'), 'trail-v2.3.1');
});

test('tagNameFor: semver の形でない版は例外にする', () => {
  for (const bad of ['', '2.3', 'v2.3.1', '2.3.1-beta.1', '2.3.1; rm -rf /', undefined]) {
    assert.throws(() => tagNameFor('trail-v', bad), /version/);
  }
});

const at = (version, ...targets) => targets.map((target) => ({ version, target }));

test('decidePublish: タグがあれば、Marketplace の一覧が無くても公開しない', () => {
  for (const published of [[], null]) {
    const d = decidePublish({ version: '2.3.1', tagExists: true, published });
    assert.deepEqual(d, { publish: false, reason: 'tag-exists', missingTargets: [] });
  }
});

test('decidePublish: 全ターゲットに同じ版があれば公開しない', () => {
  const published = [...at('2.3.0', ...TARGETS), ...at('2.2.0', ...TARGETS)];
  const d = decidePublish({ version: '2.3.0', tagExists: false, published });
  assert.deepEqual(d, { publish: false, reason: 'already-on-marketplace', missingTargets: [] });
});

test('decidePublish: 一部のターゲットだけに同じ版があれば、公開せず、無いターゲットを返す', () => {
  const published = [...at('2.3.1', 'linux-x64', 'win32-x64'), ...at('2.3.0', ...TARGETS)];
  const d = decidePublish({ version: '2.3.1', tagExists: false, published });
  assert.deepEqual(d, {
    publish: false,
    reason: 'partially-on-marketplace',
    missingTargets: ['linux-arm64', 'win32-arm64'],
  });
});

test('decidePublish: 全プラットフォーム共通の同じ版があれば公開しない', () => {
  const d = decidePublish({ version: '2.3.1', tagExists: false, published: at('2.3.1', null) });
  assert.deepEqual(d, { publish: false, reason: 'already-on-marketplace', missingTargets: [] });
});

test('decidePublish: タグも Marketplace の同じ版も無ければ公開する', () => {
  const d = decidePublish({ version: '2.3.1', tagExists: false, published: at('2.3.0', ...TARGETS) });
  assert.deepEqual(d, { publish: true, reason: 'new-version', missingTargets: [] });
});

test('decidePublish: 版の前方一致では同じ版とみなさない', () => {
  const published = [...at('2.3.10', ...TARGETS), ...at('12.3.1', ...TARGETS)];
  assert.equal(decidePublish({ version: '2.3.1', tagExists: false, published }).publish, true);
});

test('decidePublish: タグが無く Marketplace の一覧を得られなければ例外にする', () => {
  assert.throws(() => decidePublish({ version: '2.3.1', tagExists: false, published: null }), /Marketplace/);
});

test('parseMarketplaceVersions: vsce show --json から版とターゲットを取り出す', () => {
  const json = JSON.stringify({ versions: [{ version: '2.3.0', targetPlatform: 'linux-x64' }, { version: '1.0.0' }] });
  assert.deepEqual(parseMarketplaceVersions(json), [
    { version: '2.3.0', target: 'linux-x64' },
    { version: '1.0.0', target: null },
  ]);
});

test('parseMarketplaceVersions: JSON でない・versions が配列でない・空なら null を返す', () => {
  for (const bad of ['not json', '', '{}', '{"versions":"x"}', '{"versions":[]}']) {
    assert.equal(parseMarketplaceVersions(bad), null);
  }
});

test('parseMarketplaceVersions: 版の形でない要素が混ざれば null を返す', () => {
  for (const bad of [{}, null, { version: '' }, { version: ' ' }, { version: 'latest' }, { version: '2.3' }]) {
    assert.equal(parseMarketplaceVersions(JSON.stringify({ versions: [{ version: '2.3.0' }, bad] })), null);
  }
});

test('decideRelease: 公開したら GitHub Release を作る', () => {
  const input = { publish: true, tagExists: false, tagSha: null, headSha: 'aaa', releaseExists: false };
  assert.equal(decideRelease(input), true);
});

test('decideRelease: タグがこのコミットを指し Release が無ければ、作り直す', () => {
  const input = { publish: false, tagExists: true, tagSha: 'aaa', headSha: 'aaa', releaseExists: false };
  assert.equal(decideRelease(input), true);
});

test('decideRelease: Release が既にあれば作らない', () => {
  const input = { publish: false, tagExists: true, tagSha: 'aaa', headSha: 'aaa', releaseExists: true };
  assert.equal(decideRelease(input), false);
});

test('decideRelease: タグが別のコミットを指していれば作らない', () => {
  const input = { publish: false, tagExists: true, tagSha: 'bbb', headSha: 'aaa', releaseExists: false };
  assert.equal(decideRelease(input), false);
});

test('decideRelease: タグもコミットも分からなければ作らない', () => {
  assert.equal(decideRelease({ publish: false, tagExists: true, tagSha: '', headSha: '', releaseExists: false }), false);
  assert.equal(decideRelease({ publish: false, tagExists: false, tagSha: null, headSha: 'aaa', releaseExists: false }), false);
});
