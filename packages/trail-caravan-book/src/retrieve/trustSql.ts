import { isTrust, type Trust } from './trust';

/**
 * trust.ts の写像を SQL 式にしたもの。除外（exclude_trust）を LIMIT より前に掛けるため、区分を SQL で
 * 出す必要がある。後から JS で間引くと、上限まで返せる項目があっても返る件数が減り、total とも合わない。
 *
 * 写像の正本は trust.ts の関数。式との一致は __tests__/retrieve/trustSql.test.ts が実 DB で確かめる。
 */

/** findingTrust と同じ写像。`review` と `finding` は caravan_reviews / caravan_review_findings の別名 */
export function findingTrustSql(review: string, finding: string): string {
  return `CASE
    WHEN ${review}.trust IS NULL OR ${review}.trust = 'external' THEN 'external'
    WHEN ${review}.trust = 'agent'
      OR ${finding}.extracted_by LIKE 'llm:%' OR ${finding}.extracted_by LIKE 'agent:%' THEN 'agent'
    ELSE 'primary' END`;
}

/** `AND <式> NOT IN (...)` の断片。除外が無ければ空文字 */
export function trustExclusionSql(
  trustExpr: string,
  exclude: readonly Trust[] | undefined,
): { readonly sql: string; readonly params: Trust[] } {
  if (exclude === undefined || exclude.length === 0) return { sql: '', params: [] };
  const unique = [...new Set(exclude)];
  return { sql: ` AND (${trustExpr}) NOT IN (${unique.map(() => '?').join(', ')})`, params: unique };
}

/** SQL が返した区分の値。CHECK で守られているが、想定外の値は external に倒す */
export function toTrust(value: unknown): Trust {
  return isTrust(value) ? value : 'external';
}
