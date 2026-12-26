/**
 * Content-Security-Policy の組み立て。
 *
 * `/embed` だけを iframe に入れられるようにし、入れてよい親は
 * `TRAIL_EMBED_ALLOWED_ORIGINS` で挙げたオリジンに限る。
 */

/** iframe への埋め込みを許すパス。 */
export const EMBED_PATH = '/embed';

/** ホスト名に許す文字。`*`（ワイルドカード）と `;` `,` `'`（CSP の区切り）を通さない。 */
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

/**
 * 空白区切りのオリジン一覧を読む。
 * CSP へそのまま連結する値なので、http(s) で、ホスト名が英数字・`.`・`-` だけの
 * オリジンを残す。`URL.origin` はホスト名の `*` や `;` を保つため、URL として
 * 読めることだけでは足りない。
 */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  const origins = new Set<string>();
  for (const token of raw.split(/\s+/)) {
    if (!token) continue;
    const origin = toHttpOrigin(token);
    if (origin) origins.add(origin);
  }
  return [...origins];
}

function toHttpOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // URL として読めない値は設定の誤りとして捨てる
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!HOSTNAME_RE.test(url.hostname)) return null;
  return url.origin;
}

export interface CspInput {
  readonly pathname: string;
  readonly nonce: string;
  readonly isDev: boolean;
  readonly supabaseUrl: string | undefined;
  readonly allowedOrigins: readonly string[];
}

export function buildCsp(input: CspInput): string {
  const supabaseOrigin = input.supabaseUrl ? toHttpOrigin(input.supabaseUrl) : null;
  const connectSrc = ["'self'", ...(supabaseOrigin ? [supabaseOrigin] : [])].join(' ');
  const frameAncestors =
    input.pathname === EMBED_PATH ? ["'self'", ...input.allowedOrigins].join(' ') : "'none'";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${input.nonce}'${input.isDev ? " 'unsafe-eval'" : ''}`,
    // ビューアは要素の style 属性で配色と寸法を与える
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}
