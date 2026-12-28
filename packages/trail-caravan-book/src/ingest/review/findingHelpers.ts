import type { FindingSeverity } from '../judgment-log/types';
import { KNOWN_FILE_EXT_SOURCE, normalizeTargetPath } from './normalizeTargetPath';

/**
 * 指摘群の最大重大度を返す（error > warn > info）。caravan_reviews.severity_overall に使う。
 * 指摘が無ければ 'info'。
 */
export function maxSeverity(
  findings: ReadonlyArray<{ severity: FindingSeverity }>,
): FindingSeverity {
  let result: FindingSeverity = 'info';
  for (const f of findings) {
    if (f.severity === 'error') return 'error';
    if (f.severity === 'warn') result = 'warn';
  }
  return result;
}

/**
 * 「文脈として常に言及されるが、指摘の対象ではない」正本ファイル。
 *
 * 指摘本文は規約やメモリの根拠としてこれらを引くことが多く、リポジトリ内で
 * 一意に解決してしまうため、そのまま対象にすると誤リンクの温床になる。
 * 逆にこれらが本当に対象なら、`- **対象**:` 行に明示されるので拾える。
 */
const CONTEXTUAL_BASENAMES: ReadonlySet<string> = new Set([
  'CLAUDE.md',
  'AGENTS.md',
  'README.md',
  'MEMORY.md',
]);

/** ディレクトリ区切りを持たない既知拡張子のファイル名。 */
const BARE_BASENAME_RE = new RegExp(String.raw`^[\w.\-]+\.(?:${KNOWN_FILE_EXT_SOURCE})$`, 'i');

/**
 * 指摘本文から「裸のファイル名」候補を出現順に抽出する。
 *
 * 実データでは、対象パスが空の指摘の大半が `` `cli.ts` `` `` `pipelineWatchdog.ts:33-38` ``
 * のようにファイル名だけを書いている。
 *
 * ここで返すのは**候補**であって対象ではない。リポジトリ相対パスへ落とす責務は
 * `resolveByBasename` が持ち、そこで実在と一意性を検査する（同名ファイルが複数在れば
 * 採用しない）。この分担は `resolveTargetRepo` と同じ「実在で決める、推測しない」方針。
 *
 * バッククォート内に限るのは、散文中の語（`cli.ts が落ちる` の類ではなく、`次の 3 点.md`
 * のような偶然パスに見える日本語）を拾わないため。レビュー本文でファイル名は
 * 例外なくバッククォートで書かれている。
 */
export function extractBasenameCandidates(text: string): string[] {
  if (!text) return [];

  const candidates: string[] = [];
  const seen = new Set<string>();
  const re = /`([^`\n]+)`/g;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    const normalized = normalizeTargetPath(m[1].trim());
    if (normalized === null) continue;
    if (normalized.absolute || normalized.path.includes('/')) continue;
    if (!BARE_BASENAME_RE.test(normalized.path)) continue;
    if (CONTEXTUAL_BASENAMES.has(normalized.path)) continue;
    if (seen.has(normalized.path)) continue;
    seen.add(normalized.path);
    candidates.push(normalized.path);
  }

  return candidates;
}
