import { compareCodeUnits } from '@anytime-markdown/trail-activity/compareCodeUnits';

/** 修正コミット 1 件と、対象に含まれるファイル（現在のパス） */
export interface FileFix {
  readonly sha: string;
  readonly subject: string;
  readonly committedAt: string;
  readonly files: readonly string[];
}

export interface RecurringFile {
  readonly file: string;
  /** 新しい順 */
  readonly fixes: readonly FileFix[];
}

export interface RecurringFiles {
  readonly files: RecurringFile[];
  /** レビュー指摘への対処とみなして数えなかった修正コミットの件数 */
  readonly reviewFixesExcluded: number;
}

/** 再発とみなす修正の回数 */
const MIN_RECURRING_COUNT = 2;

const REVIEW_FIX_SUBJECT =
  /レビュー[^、。]{0,20}指摘(?:\s*\d+\s*件)?(?:を(?:直|反映|対処|対応|修正)|の?対[処応]|に従|と|[（）]|$)|(?:独立|相互|マージ前)レビュー|SonarCloud|(?:address|appl|fix|resolv)\w* .{0,40}review (?:finding|comment|feedback)/i;

/**
 * レビュー指摘への対処か。マージ前の手直しで、利用者に届いた不具合の再発ではない。
 * 指摘を「直す」と書いた件名などに限る（レビュー指摘を扱う機能そのものの不具合は数えるため）
 */
export function isReviewFixSubject(subject: string): boolean {
  return REVIEW_FIX_SUBJECT.test(subject);
}

/** どの修正でも一緒に変わるため、名指しされない限り再発の場所とみなさないファイル */
function isCompanionFile(filePath: string): boolean {
  const name = filePath.slice(filePath.lastIndexOf('/') + 1);
  return (
    /^(?:CHANGELOG|README)\b.*\.md$/i.test(name) ||
    /^package(?:-lock|\.nls(?:\.[\w-]+)?)?\.json$/.test(name) ||
    /\.(?:test|spec)\.\w+$/.test(name) ||
    filePath.includes('/__tests__/')
  );
}

/**
 * 2 回以上直したファイルを、回数の多い順（同数なら最近直した順）に返す。
 * @param fixes 新しい順の修正コミット
 * @param named 名指しされたファイル。変更履歴やテストでも数える
 */
export function groupRecurringFiles(fixes: readonly FileFix[], named: ReadonlySet<string>): RecurringFiles {
  const byFile = new Map<string, FileFix[]>();
  let reviewFixesExcluded = 0;
  for (const fix of fixes) {
    const files = new Set(fix.files.filter((f) => named.has(f) || !isCompanionFile(f)));
    if (files.size === 0) continue;
    if (isReviewFixSubject(fix.subject)) {
      reviewFixesExcluded += 1;
      continue;
    }
    for (const file of files) {
      const list = byFile.get(file);
      if (list) list.push(fix);
      else byFile.set(file, [fix]);
    }
  }
  const files = [...byFile]
    .filter(([, list]) => list.length >= MIN_RECURRING_COUNT)
    .sort(
      ([fileA, a], [fileB, b]) =>
        b.length - a.length || compareCodeUnits(b[0].committedAt, a[0].committedAt) || compareCodeUnits(fileA, fileB),
    )
    .map(([file, list]) => ({ file, fixes: list }));
  return { files, reviewFixesExcluded };
}
