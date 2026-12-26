// 公開するかどうかの判定（純粋関数）。
// 設計書: <docsRoot>/spec/31.trail/01.vscode-trail-extension/release-pipeline.ja.md §5

import { TARGETS } from './targets.mjs';

const TAG_PREFIX = 'trail-v';
// Why not prerelease（2.3.1-beta.1 など）: Marketplace は prerelease の識別子を受け付けない。
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
// Marketplace の一覧は、過去の版の形（接尾辞つきなど）まで拒まない。版の形でない文字列だけを拒む。
const MARKETPLACE_VERSION_PATTERN = /^\d+\.\d+\.\d+/;

/**
 * @typedef {{ version: string, target: string | null }} PublishedVsix target が null なら全プラットフォーム共通
 */

/**
 * @param {unknown} version
 * @returns {string} `trail-v<version>`
 */
export function tagNameFor(version) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new Error(`version must be x.y.z: ${JSON.stringify(version)}`);
  }
  return `${TAG_PREFIX}${version}`;
}

/**
 * `vsce show <id> --json` の出力から、Marketplace にある版とターゲットの一覧を取り出す。
 * 読み取れない出力は空の一覧にせず null を返す。空の一覧を「同じ版は無い」と読むと、
 * 照会の失敗がそのまま公開につながるためである。
 * @param {string} json
 * @returns {PublishedVsix[] | null}
 */
export function parseMarketplaceVersions(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const versions = parsed?.versions;
  if (!Array.isArray(versions) || versions.length === 0) return null;
  const valid = versions.every(
    (v) => typeof v?.version === 'string' && MARKETPLACE_VERSION_PATTERN.test(v.version),
  );
  if (!valid) return null;
  return versions.map((v) => ({
    version: v.version,
    target: typeof v.targetPlatform === 'string' ? v.targetPlatform : null,
  }));
}

/**
 * @param {{ version: string, tagExists: boolean, published: PublishedVsix[] | null }} input
 * @returns {{
 *   publish: boolean,
 *   reason: 'tag-exists' | 'already-on-marketplace' | 'partially-on-marketplace' | 'new-version',
 *   missingTargets: string[],
 * }}
 */
export function decidePublish({ version, tagExists, published }) {
  tagNameFor(version);
  if (tagExists) {
    return { publish: false, reason: 'tag-exists', missingTargets: [] };
  }
  if (published === null) {
    throw new Error('Marketplace の版の一覧を取得できないため、公開するかを判定できない');
  }
  const same = published.filter((p) => p.version === version);
  if (same.length === 0) {
    return { publish: true, reason: 'new-version', missingTargets: [] };
  }
  // 一部だけある場合も公開しない。別のコミットの VSIX が同じ版に混ざるためである。
  // 残りのターゲットは、元の実行の失敗したジョブを再実行して公開する。
  const universal = same.some((p) => p.target === null);
  const missingTargets = universal ? [] : TARGETS.filter((t) => !same.some((p) => p.target === t));
  return {
    publish: false,
    reason: missingTargets.length === 0 ? 'already-on-marketplace' : 'partially-on-marketplace',
    missingTargets,
  };
}

/**
 * GitHub Release を作るかどうか。公開した場合に加えて、タグの push の後で Release の作成だけが
 * 失敗した実行を後から復旧できるよう、タグがこのコミットを指し Release が無い場合も作る。
 * @param {{ publish: boolean, tagExists: boolean, tagSha: string | null, headSha: string, releaseExists: boolean }} input
 * @returns {boolean}
 */
export function decideRelease({ publish, tagExists, tagSha, headSha, releaseExists }) {
  if (publish) return true;
  if (!tagExists || releaseExists) return false;
  return Boolean(tagSha) && Boolean(headSha) && tagSha === headSha;
}
