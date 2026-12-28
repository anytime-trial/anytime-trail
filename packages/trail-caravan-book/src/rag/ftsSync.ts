import type { CaravanDbConnection } from '../db/connection/types';
import { splitIdentifierSubtokens } from './identifierTokens';

export function aliasesJsonToText(aliasesJson: string | null | undefined): string {
  if (!aliasesJson) return '';
  try {
    const parsed: unknown = JSON.parse(aliasesJson);
    if (!Array.isArray(parsed)) return '';
    return parsed.filter((v): v is string => typeof v === 'string').join(' ');
  } catch {
    return '';
  }
}

/**
 * FTS の aliases_text 列に入れる文字列を組み立てる（B1・memory-core spec §7.4）。
 * aliases に加えて display_name / canonical_name の識別子分割サブトークンを含め、
 * `blockAlignment` のような部分識別子クエリを unicode61 の索引トークンへ届かせる。
 * 知識グラフは 058 で廃止した。この関数は、それより前の移行（030 と全文索引の作り直し）だけが呼ぶ。
 */
export function buildEntityAliasesText(
  displayName: string | null | undefined,
  canonicalName: string | null | undefined,
  aliasesJson: string | null | undefined,
): string {
  const subtokens = new Set<string>([
    ...splitIdentifierSubtokens(displayName ?? ''),
    ...splitIdentifierSubtokens(canonicalName ?? ''),
  ]);
  return [aliasesJsonToText(aliasesJson), ...subtokens].filter((s) => s.length > 0).join(' ');
}
