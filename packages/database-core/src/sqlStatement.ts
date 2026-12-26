/**
 * SQL 文の種別を、コメント・文字列・引用識別子を区別して調べる。
 *
 * 先頭語の判定を正規表現の置換で行うと、`/* -- *\/` のような入れ子のコメント、
 * 文字列の中の括弧やキーワード、先頭の空文（`;`）を取り違える。文の種別は
 * 「トランザクション制御文を拒否する」「書き込みを検知する」「LIMIT を付ける」の
 * 判断に使うため、取り違えは変更の消失や取りこぼしにつながる。
 */

interface Token {
  readonly kind: 'word' | 'punct';
  /** word は大文字化したもの、punct は 1 文字 */
  readonly text: string;
  readonly end: number;
}

const WORD_START = /[A-Za-z_]/;
const WORD_BODY = /\w/;
const CLOSING_QUOTE: Readonly<Record<string, string>> = { "'": "'", '"': '"', '`': '`', '[': ']' };

/** 引用された区間（文字列・引用識別子）の終端の次の位置を返す。閉じていなければ末尾。 */
function skipQuoted(sql: string, start: number): number {
  const close = CLOSING_QUOTE[sql[start] ?? ''] ?? '';
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] !== close) {
      i++;
      continue;
    }
    // '' や "" は引用符のエスケープ（[...] には無い）
    if (close !== ']' && sql[i + 1] === close) {
      i += 2;
      continue;
    }
    return i + 1;
  }
  return sql.length;
}

/** コメントなら終端の次の位置を、コメントでなければ start を返す。 */
function skipComment(sql: string, start: number): number {
  if (sql.startsWith('--', start)) {
    const nl = sql.indexOf('\n', start);
    return nl === -1 ? sql.length : nl + 1;
  }
  if (sql.startsWith('/*', start)) {
    const close = sql.indexOf('*/', start + 2);
    return close === -1 ? sql.length : close + 2;
  }
  return start;
}

/** 空白とコメントを除いた字句を順に返す。文字列と引用識別子は 1 つの punct（`'`）として返す。 */
function* tokenize(sql: string): Generator<Token> {
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] ?? '';
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const afterComment = skipComment(sql, i);
    if (afterComment !== i) {
      i = afterComment;
      continue;
    }
    if (c in CLOSING_QUOTE) {
      i = skipQuoted(sql, i);
      yield { kind: 'punct', text: "'", end: i };
      continue;
    }
    if (WORD_START.test(c)) {
      let j = i + 1;
      while (j < sql.length && WORD_BODY.test(sql[j] ?? '')) j++;
      yield { kind: 'word', text: sql.slice(i, j).toUpperCase(), end: j };
      i = j;
      continue;
    }
    i++;
    yield { kind: 'punct', text: c, end: i };
  }
}

/** WITH 句の後ろに来る、文の本体を始める語。 */
const WITH_BODY_KEYWORDS = new Set(['SELECT', 'VALUES', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE']);

export interface SqlStatementInfo {
  /**
   * 文の種別を決める語（大文字）。先頭の空文と `EXPLAIN [QUERY PLAN]` を飛ばし、
   * `WITH` で始まる文では本体（SELECT / INSERT など）の語を返す。判定できなければ空文字。
   */
  readonly keyword: string;
  /** `EXPLAIN` が付いているか（付いていれば、文は実行されず計画だけが返る）。 */
  readonly explain: boolean;
  /** 最初の文に `=` か `(` が含まれるか（`PRAGMA name` と `PRAGMA name = v` の区別に使う）。 */
  readonly hasAssignmentOrCall: boolean;
  /** 末尾の空白・コメント・`;` を除いた本文の長さ。 */
  readonly contentEnd: number;
}

export function analyzeSqlStatement(sql: string): SqlStatementInfo {
  let keyword = '';
  let explain = false;
  let hasAssignmentOrCall = false;
  let contentEnd = 0;
  let depth = 0;
  let inWith = false;
  let started = false;
  // EXPLAIN の直後に来うる QUERY PLAN を読み飛ばすための状態
  let afterExplain = false;

  for (const t of tokenize(sql)) {
    // `;` は文の種別に関わらない。先頭の空文（`;COMMIT`）も末尾の `;` もここで飛ばす。
    if (t.kind === 'punct' && t.text === ';') continue;
    contentEnd = t.end;
    if (t.kind === 'punct') {
      if (t.text === '(') depth++;
      else if (t.text === ')') depth--;
      if (t.text === '(' || t.text === '=') hasAssignmentOrCall = true;
      started = true;
      continue;
    }
    if (!started) {
      started = true;
      if (t.text === 'EXPLAIN') {
        explain = true;
        afterExplain = true;
        started = false;
        continue;
      }
      if (afterExplain && (t.text === 'QUERY' || t.text === 'PLAN')) {
        started = false;
        continue;
      }
      if (t.text === 'WITH') {
        inWith = true;
        continue;
      }
      keyword = t.text;
      continue;
    }
    if (inWith && keyword === '' && depth === 0 && WITH_BODY_KEYWORDS.has(t.text)) {
      keyword = t.text;
      inWith = false;
    }
  }
  return { keyword, explain, hasAssignmentOrCall, contentEnd };
}
