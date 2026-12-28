import { normalizeTargetPath } from '../review/normalizeTargetPath';
import type {
  FindingCategory,
  FindingDetail,
  FindingSeverity,
  FindingTarget,
  JudgmentLogChild,
  JudgmentLogNoteLabel,
  NoteReviewReference,
} from './types';

/**
 * 判断ログの項目から、レビュー指摘を読む純粋関数（spec 31.trail/24 §8.1・§8.2）。
 *
 * - 指摘型: `- 指摘: #<番号> <題>（<重大度>、<カテゴリ>、`<パス>:<行>`、<合意 | 係争 | 未検証>: <説明>）`
 * - 行型: `- <決定 | 却下 | 残り>: レビュー指摘（<重大度>、`<パス>:<行>`）<本文>`
 * - 番号の参照: `- <決定 | 却下 | 残り>: 指摘 #1〜#4、#6 …`
 */
const CATEGORIES: readonly FindingCategory[] = ['design', 'a11y', 'security', 'perf', 'naming', 'spec', 'logic', 'other'];

const FINDING_BODY = /^#(\d{1,4}) (.+?)（(error|warn|info)、([^、（）]+)、(.*)）$/;
const REVIEW_NOTE_HEAD = /^(?:マージ前|再)?(レビュー)?指摘 ?/;
const NUMBER_ITEM = String.raw`#\d{1,4}(?:\s*[〜～]\s*#?\d{1,4})?`;
const NUMBER_LIST = new RegExp(String.raw`^${NUMBER_ITEM}(?:\s*[、・,と]\s*${NUMBER_ITEM})*`);
const SEVERITY_HEAD = /^(error|warn|info)(?=、|$)/;
const PATH_WITH_LINE = /^(.+?)(?::(\d+)(?:-(\d+))?(?:\s*[,、].*)?)?$/;
/** バッククォートの無いパス（拡張子を持つ、空白の無い語） */
const BARE_PATH = /[^\s、（）`]+\.[A-Za-z]+(?::\d+(?:-\d+)?)?/;
/** 直していないことを述べる決定。SHA が無いときだけ却下とみなす */
const DECLINED = /見送|残した|対応しない|直さない/;
/** 括弧と本文をつなぐ助詞と読点。残すと指摘の本文が「、」や「を受け」で始まる */
const LEADING_JOINT = /^(?:に対し(?:て)?|を受け(?:て)?|[のをは])?[、。\s]*/;
/** 番号の範囲の上限。書き間違い（#1〜#9999）で大量の参照を作らない */
const MAX_RANGE = 200;

export function parseFindingBody(body: string, children: readonly JudgmentLogChild[]): FindingDetail | null {
  const m = FINDING_BODY.exec(body);
  if (!m) return null;
  const target = readTarget(m[5]);
  if (target === null) return null;
  const child = (key: string): string => children.find((c) => c.key === key)?.value ?? '';
  const verdict = child('判定');
  const text = [m[2], child('問題'), verdict === '' ? '' : `判定: ${verdict}`].filter((s) => s !== '').join('\n\n');
  return {
    kind: 'finding',
    number: Number(m[1]),
    severity: m[3] as FindingSeverity,
    category: CATEGORIES.find((c) => c === m[4]) ?? 'other',
    target,
    text,
    suggestion: child('提案'),
    raisedByCodex: /codex|双方/i.test(m[5]),
  };
}

/** 指摘に触れない本文は null。`unreadable` は、行型の書式で始まるのに重大度かパスを読めなかったことを示す。 */
export function parseNoteReviewReference(label: JudgmentLogNoteLabel, body: string): NoteReviewReference | null {
  if (label === '訂正') return null;
  const head = REVIEW_NOTE_HEAD.exec(body);
  if (!head) return null;
  let rest = body.slice(head[0].length);
  const list = NUMBER_LIST.exec(rest);
  const numbers = list ? expandNumbers(list[0]) : [];
  if (list) rest = rest.slice(list[0].length);
  const paren = leadingParen(rest);
  if (numbers.length === 0 && (head[1] === undefined || paren === null)) return null;

  const inline = paren === null ? null : readInline(paren.inner, rest.slice(paren.length), body);
  const commitSha = findCommitSha(body);
  return {
    numbers,
    inline,
    unreadable: numbers.length === 0 && inline === null,
    disposition: dispositionOf(label, body, commitSha),
    commitSha: label === '決定' ? commitSha : null,
  };
}

function dispositionOf(
  label: Exclude<JudgmentLogNoteLabel, '訂正'>,
  body: string,
  commitSha: string | null,
): NoteReviewReference['disposition'] {
  if (label === '却下') return 'dismissed';
  if (label === '残り') return 'deferred';
  return commitSha === null && DECLINED.test(body.split('。')[0]) ? 'dismissed' : 'fixed';
}

function readInline(inner: string, after: string, body: string): NoteReviewReference['inline'] {
  const severity = SEVERITY_HEAD.exec(inner);
  if (!severity) return null;
  const target = readTarget(inner.slice(severity[0].length));
  if (target === null) return null;
  const text = after.replace(LEADING_JOINT, '').trim();
  return { severity: severity[1] as FindingSeverity, target, text: text === '' ? body : text };
}

/** 最初のパス。バッククォートの中を優先し、無ければ拡張子を持つ語を読む。 */
function readTarget(text: string): FindingTarget | null {
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const bare = BARE_PATH.exec(text)?.[0];
  for (const candidate of quoted.length > 0 ? quoted : bare === undefined ? [] : [bare]) {
    const m = PATH_WITH_LINE.exec(candidate.trim());
    if (!m || !/[./]/.test(m[1]) || normalizeTargetPath(m[1]) === null) continue;
    return { path: m[1], lineStart: m[2] ? Number(m[2]) : null, lineEnd: m[3] ? Number(m[3]) : null };
  }
  return null;
}

/** 先頭の全角括弧の中身。入れ子を数える。 */
function leadingParen(text: string): { readonly inner: string; readonly length: number } | null {
  if (!text.startsWith('（')) return null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '（') depth += 1;
    else if (text[i] === '）' && --depth === 0) return { inner: text.slice(1, i), length: i + 1 };
  }
  return null;
}

function expandNumbers(list: string): number[] {
  const out = new Set<number>();
  for (const m of list.matchAll(/#(\d{1,4})(?:\s*[〜～]\s*#?(\d{1,4}))?/g)) {
    const from = Number(m[1]);
    const to = Math.min(m[2] === undefined ? from : Number(m[2]), from + MAX_RANGE);
    for (let n = from; n <= Math.max(from, to); n++) out.add(n);
  }
  return [...out];
}

/** 括弧の中の最初のコミット SHA（小文字に揃える）。数字だけの語（日付など）は SHA と読まない。 */
function findCommitSha(body: string): string | null {
  for (const paren of body.matchAll(/（([^（）]*)）/g)) {
    for (const word of paren[1].matchAll(/(?<![0-9A-Za-z_./-])[0-9a-fA-F]{7,40}(?![0-9A-Za-z_./-])/g)) {
      if (/[a-f]/i.test(word[0])) return word[0].toLowerCase();
    }
  }
  return null;
}
