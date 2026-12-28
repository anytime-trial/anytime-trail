export type ApprovalResult = '承認' | '修正して承認' | '差し戻し';

export interface ApprovalBody {
  readonly subject: string;
  readonly delegated: boolean;
  readonly result: ApprovalResult;
  readonly reason: string;
}

/** `<主題>（<判断者>: <結果>）。<理由>`。主題に全角括弧を含めても最初の判断者の括弧で区切る。 */
const REASON_OUTSIDE = /^(.+?)（(人|代行): (承認|修正して承認|差し戻し)）(?:。(.*))?$/;
/** 人の承認で、理由を括弧の中に書いた形（`（人: 承認。<理由>）`）。代行は fail-closed のため受け付けない。 */
const REASON_INSIDE = /^(.+?)（人: (承認|修正して承認|差し戻し)。(.+)$/;
/**
 * 主題に代行の括弧が残っていれば、崩れた代行の後ろにある「（人: 承認）」を判断者と読み違えている。
 * 人の承認として通すと代行の条件を検査しないため、書式外にする（コロンの全角・半角を問わない）。
 */
const DELEGATION_IN_SUBJECT = /（\s*代行\s*[:：]/;

/**
 * 判断ログの「承認」の本文を読む純粋関数。書式外は null（spec 31.trail/24 §2.2）。
 * 取り込みと、取り込めなかった承認を数える mcp-trail の両方が使い、判定を食い違わせない。
 */
export function parseApprovalBody(body: string): ApprovalBody | null {
  const parsed = matchReasonOutside(body) ?? matchReasonInside(body);
  if (parsed === null || parsed.subject === '' || DELEGATION_IN_SUBJECT.test(parsed.subject)) return null;
  // 代行できるのは承認だけ
  if (parsed.delegated && parsed.result !== '承認') return null;
  return parsed;
}

function matchReasonOutside(body: string): ApprovalBody | null {
  const m = REASON_OUTSIDE.exec(body);
  if (!m) return null;
  return { subject: m[1].trim(), delegated: m[2] === '代行', result: m[3] as ApprovalResult, reason: (m[4] ?? '').trim() };
}

function matchReasonInside(body: string): ApprovalBody | null {
  const m = REASON_INSIDE.exec(body);
  if (!m) return null;
  const close = closingParenIndex(m[3]);
  if (close < 0) return null;
  const after = m[3].slice(close + 1);
  // 閉じ括弧の後は、行末か「。」に続く理由だけを認める（外に書く形と同じ）
  if (after !== '' && !after.startsWith('。')) return null;
  const reason = `${m[3].slice(0, close)}${after}`.trim();
  return { subject: m[1].trim(), delegated: false, result: m[2] as ApprovalResult, reason };
}

/** 開いた状態から始めて、対応する閉じ括弧の位置を返す。無ければ -1 */
function closingParenIndex(text: string): number {
  let depth = 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '（') depth += 1;
    else if (text[i] === '）' && --depth === 0) return i;
  }
  return -1;
}
