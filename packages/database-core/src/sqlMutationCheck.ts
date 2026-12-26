const MUTATION_KEYWORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'CREATE',
  'ALTER', 'TRUNCATE', 'REPLACE', 'ATTACH', 'DETACH',
  'REINDEX', 'VACUUM',
]);

export function isMutationSql(sql: string): boolean {
  if (!sql) return false;
  const stripped = stripCommentsAndLeadingWith(sql).trimStart();
  if (!stripped) return false;
  const firstToken = stripped.split(/\s+/, 1)[0]?.toUpperCase() ?? '';
  return MUTATION_KEYWORDS.has(firstToken);
}

function stripCommentsAndLeadingWith(sql: string): string {
  const s = sql.replace(/--[^\n]*\n?/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const withMatch = /^\s*WITH\s+/i.exec(s);
  if (withMatch) {
    let depth = 0;
    let i = withMatch[0].length;
    while (i < s.length) {
      const c = s[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (
        depth === 0 &&
        // 位置 i から始まる語だけを見る。窓の途中の語まで拾うと、CTE の括弧内の
        // SELECT を本体と誤認し、`WITH ... INSERT` を読み取りと判定してしまう。
        !/\w/.test(s[i - 1] ?? ' ') &&
        /^(SELECT|INSERT|UPDATE|DELETE|REPLACE)\b/i.test(s.substring(i, i + 8))
      ) {
        return s.substring(i);
      }
      i++;
    }
  }
  return s;
}
