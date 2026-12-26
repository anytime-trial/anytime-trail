/**
 * ドキュメントリンクの転送先（GitHub の blob URL）を組み立てる。
 * リポジトリは `DOCS_GITHUB_REPO`、ブランチは main に固定する。
 */

export type DocsBlobUrlResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: 'repo-missing' | 'repo-invalid' | 'path-invalid' };

const OWNER_REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;
const GITHUB_URL_RE = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/;
const DOCS_BRANCH = 'main';

/** `owner/repo` か `https://github.com/owner/repo(.git)` を `owner/repo` に揃える。 */
function extractOwnerRepo(raw: string): string | null {
  const trimmed = raw.trim();
  const fromUrl = GITHUB_URL_RE.exec(trimmed);
  const candidate = fromUrl ? fromUrl[1] : trimmed;
  if (!OWNER_REPO_RE.test(candidate)) return null;
  // `.` と `..` はリポジトリ名として成り立たず、URL の階層をさかのぼる
  const repoName = candidate.split('/')[1];
  if (repoName === '.' || repoName === '..') return null;
  return candidate;
}

export function buildDocsBlobUrl(
  repoRaw: string | undefined,
  pathRaw: string | null | undefined,
): DocsBlobUrlResult {
  if (!repoRaw?.trim()) return { ok: false, reason: 'repo-missing' };
  const repo = extractOwnerRepo(repoRaw);
  if (!repo) return { ok: false, reason: 'repo-invalid' };

  if (!pathRaw?.endsWith('.md')) return { ok: false, reason: 'path-invalid' };
  const segments = pathRaw.split(/[\\/]/).filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === '..' || s === '.')) {
    return { ok: false, reason: 'path-invalid' };
  }
  const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
  return { ok: true, url: `https://github.com/${repo}/blob/${DOCS_BRANCH}/${encodedPath}` };
}
