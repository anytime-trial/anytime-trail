import { type NextRequest, NextResponse } from 'next/server';

import { buildDocsBlobUrl } from '../../../../lib/docsBlobUrl';

/**
 * GET /api/docs/open?path=<docs リポジトリ内の .md のパス>
 *
 * ドキュメントリンクを GitHub の該当ファイルへ転送する。
 * 組み立てはサーバーで行う（画面のバンドルへ設定値を埋め込まないため）。
 * リポジトリ名は転送先の URL に現れるので、秘密にはならない。
 */
export function GET(request: NextRequest): NextResponse {
  const result = buildDocsBlobUrl(
    process.env.DOCS_GITHUB_REPO,
    request.nextUrl.searchParams.get('path'),
  );
  if (result.ok) return NextResponse.redirect(result.url, 302);
  switch (result.reason) {
    case 'repo-missing':
      return NextResponse.json({ error: 'DOCS_GITHUB_REPO is not configured' }, { status: 500 });
    case 'repo-invalid':
      return NextResponse.json({ error: 'DOCS_GITHUB_REPO is invalid' }, { status: 500 });
    case 'path-invalid':
      return NextResponse.json(
        { error: 'path parameter is required and must be a .md file' },
        { status: 400 },
      );
  }
}
