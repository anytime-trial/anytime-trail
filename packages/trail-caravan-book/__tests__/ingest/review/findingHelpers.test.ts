import { extractBasenameCandidates, maxSeverity } from '../../../src/ingest/review/findingHelpers';

describe('maxSeverity', () => {
  test('empty findings → info', () => {
    expect(maxSeverity([])).toBe('info');
  });
  test('all info → info', () => {
    expect(maxSeverity([{ severity: 'info' }, { severity: 'info' }])).toBe('info');
  });
  test('warn present, no error → warn', () => {
    expect(maxSeverity([{ severity: 'info' }, { severity: 'warn' }])).toBe('warn');
  });
  test('error present → error (regardless of order)', () => {
    expect(maxSeverity([{ severity: 'warn' }, { severity: 'error' }, { severity: 'info' }])).toBe('error');
    expect(maxSeverity([{ severity: 'error' }, { severity: 'warn' }])).toBe('error');
  });
});

describe('extractBasenameCandidates', () => {
  test('バッククォート内の裸のファイル名を候補にする', () => {
    const text = '`pipelineWatchdog.ts:33-38` が `status=running` の run を書き換える';
    expect(extractBasenameCandidates(text)).toEqual(['pipelineWatchdog.ts']);
  });

  test('出現順を保ち重複を畳む', () => {
    const text = '`cli.ts` と `trailDaemonEntry.ts`、再び `cli.ts`';
    expect(extractBasenameCandidates(text)).toEqual(['cli.ts', 'trailDaemonEntry.ts']);
  });

  test('ディレクトリ区切りを含むものは候補にしない（既存の抽出器の担当）', () => {
    expect(extractBasenameCandidates('`packages/foo/src/bar.ts`')).toEqual([]);
  });

  test('絶対パスは候補にしない', () => {
    expect(extractBasenameCandidates('`/anytime-markdown/CLAUDE.md`')).toEqual([]);
  });

  test('既知拡張子でないものは候補にしない（関数名・散文の誤抽出を防ぐ）', () => {
    expect(extractBasenameCandidates('`runVerified()` と `status=running` と `.gitignore`')).toEqual([]);
  });

  test('バッククォート外のファイル名は候補にしない', () => {
    expect(extractBasenameCandidates('cli.ts が落ちる')).toEqual([]);
  });

  test('文脈として常に言及される正本ファイルは候補にしない', () => {
    expect(extractBasenameCandidates('`CLAUDE.md` の規約に従い `AGENTS.md` も見る')).toEqual([]);
  });

  test('空文字は空配列', () => {
    expect(extractBasenameCandidates('')).toEqual([]);
  });
});
