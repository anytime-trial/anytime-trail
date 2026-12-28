/**
 * コミットの記録にある古いパスを、現在のパスへ結び付ける。
 *
 * `activity_commit_files.file_path` は git の numstat の表記をそのまま持ち、改名は
 * `packages/{old => new}/a.ts` という 1 行になる。この行を改名の記録として読む。
 * 記録の無いパッケージ単位の改名だけを PACKAGE_RENAMES で補う。
 */
export interface PathRename {
  readonly from: string;
  readonly to: string;
}

export type FileExists = (path: string) => boolean;

/** 改名のコミットが DB に無いパッケージの対応（移動先に在るファイルだけを同じものとみなす）。 */
const PACKAGE_RENAMES: readonly PathRename[] = [
  { from: 'packages/trail-core', to: 'packages/trail-activity' },
  { from: 'packages/memory-core', to: 'packages/trail-caravan-book' },
];

const ARROW = ' => ';

/** git の改名表記（`a/{b => c}/d` か `a => b`）を新旧のパスに分ける。改名表記でなければ null。 */
export function parseRenameNotation(text: string): PathRename | null {
  const arrow = text.indexOf(ARROW);
  if (arrow < 0) return null;
  const open = text.lastIndexOf('{', arrow);
  const close = text.indexOf('}', arrow);
  if (open < 0 || close < 0) return { from: text.slice(0, arrow), to: text.slice(arrow + ARROW.length) };
  const head = text.slice(0, open);
  const tail = text.slice(close + 1);
  // 片側が空だと `x//a.ts` になる
  const join = (middle: string): string => `${head}${middle}${tail}`.replace('//', '/');
  return { from: join(text.slice(open + 1, arrow)), to: join(text.slice(arrow + ARROW.length, close)) };
}

/** path が base そのものか、その配下なら、base からの残り（先頭の / を含む）。それ以外は null */
function restUnder(path: string, base: string): string | null {
  if (path === base) return '';
  return path.startsWith(`${base}/`) ? path.slice(base.length) : null;
}

function movePrefix(path: string, from: string, to: string): string | null {
  const rest = restUnder(path, from);
  return rest === null ? null : `${to}${rest}`;
}

function trimTrailingSlash(path: string): string {
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

function append(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export interface ExpandedTargets {
  /** 完全一致で引くパス。改名表記の行そのものも含む */
  readonly exact: readonly string[];
  /** 配下を前方一致で引くディレクトリ（末尾の / なし） */
  readonly prefixes: readonly string[];
}

export class PathHistory {
  private readonly renames: readonly (PathRename & { readonly text: string })[];
  private readonly forward = new Map<string, string[]>();

  /**
   * @param notations 改名表記の file_path
   * @param exists 現在のファイルの実在。省くと実在に頼る判断（追跡・除外）をしない
   */
  constructor(notations: readonly string[], private readonly exists?: FileExists) {
    this.renames = notations.flatMap((text) => {
      const r = parseRenameNotation(text);
      return r === null ? [] : [{ ...r, text }];
    });
    for (const r of this.renames) append(this.forward, r.from, r.to);
  }

  get hasRenames(): boolean {
    return this.renames.length > 0;
  }

  /** 現在のパス。改名をたどっても現存するファイルに着かなければ null */
  toCurrent(recorded: string): string | null {
    const start = parseRenameNotation(recorded)?.to ?? recorded;
    if (this.exists === undefined) return start;
    const seen = new Set([start]);
    // Set は反復中に足した要素も訪れるので、幅優先の探索になる
    for (const path of seen) {
      if (this.exists(path)) return path;
      for (const next of this.forward.get(path) ?? []) seen.add(next);
      for (const r of PACKAGE_RENAMES) {
        const moved = movePrefix(path, r.from, r.to);
        if (moved !== null) seen.add(moved);
      }
    }
    return null;
  }

  /** 変更予定のパスに、改名前のパスを加える */
  expandTargets(targetPaths: readonly string[]): ExpandedTargets {
    const prefixes = new Set(targetPaths.map(trimTrailingSlash));
    for (const path of prefixes) {
      for (const r of PACKAGE_RENAMES) {
        const old = movePrefix(path, r.to, r.from);
        if (old !== null && !this.isCurrent(old)) prefixes.add(old);
      }
    }
    const exact = new Set(prefixes);
    const isTarget = (path: string): boolean =>
      exact.has(path) || [...prefixes].some((p) => restUnder(path, p) !== null);
    // 改名の連鎖を遡る。増えなくなるまで繰り返す
    for (let before = -1; before !== exact.size; ) {
      before = exact.size;
      for (const r of this.renames) {
        if (!isTarget(r.to)) continue;
        exact.add(r.text);
        // 改名の後に同じ名前で作られた別のファイルの履歴を混ぜない
        if (!this.isCurrent(r.from)) exact.add(r.from);
      }
    }
    return { exact: [...exact], prefixes: [...prefixes] };
  }

  private isCurrent(path: string): boolean {
    return this.exists?.(path) ?? false;
  }
}
