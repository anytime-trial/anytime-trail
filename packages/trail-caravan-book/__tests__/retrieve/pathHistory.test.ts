import { parseRenameNotation, PathHistory } from '../../src/retrieve/pathHistory';

describe('parseRenameNotation', () => {
  test.each([
    ['packages/{trail-core => trail-activity}/src/a.ts', 'packages/trail-core/src/a.ts', 'packages/trail-activity/src/a.ts'],
    ['packages/x/{ => domain}/a.ts', 'packages/x/a.ts', 'packages/x/domain/a.ts'],
    ['packages/x/{domain => }/a.ts', 'packages/x/domain/a.ts', 'packages/x/a.ts'],
    ['old/a.ts => new/b.ts', 'old/a.ts', 'new/b.ts'],
  ])('%s', (text, from, to) => {
    expect(parseRenameNotation(text)).toEqual({ from, to });
  });

  test('改名表記でないパスは null', () => {
    expect(parseRenameNotation('packages/x/a.ts')).toBeNull();
  });
});

describe('PathHistory', () => {
  const exists = (...files: string[]) => (p: string) => files.includes(p);

  test('改名の記録を 2 段たどって現存するパスへ直す', () => {
    const h = new PathHistory(['packages/{a => b}/x.ts', 'packages/{b => c}/x.ts'], exists('packages/c/x.ts'));
    expect(h.toCurrent('packages/a/x.ts')).toBe('packages/c/x.ts');
    expect(h.toCurrent('packages/{a => b}/x.ts')).toBe('packages/c/x.ts');
  });

  test('記録の無いパッケージの改名は対応表で直す', () => {
    const h = new PathHistory([], exists('packages/trail-activity/src/t.ts'));
    expect(h.toCurrent('packages/trail-core/src/t.ts')).toBe('packages/trail-activity/src/t.ts');
  });

  test('たどり着く先が現存しなければ null（循環でも止まる）', () => {
    const h = new PathHistory(['{a => b}/x.ts', '{b => a}/x.ts'], exists());
    expect(h.toCurrent('a/x.ts')).toBeNull();
  });

  test('実在を確かめられないときは、表記だけを新しい側へ直して残す', () => {
    const h = new PathHistory([]);
    expect(h.toCurrent('packages/{a => b}/x.ts')).toBe('packages/b/x.ts');
    expect(h.toCurrent('packages/trail-core/t.ts')).toBe('packages/trail-core/t.ts');
  });

  test('対象の旧パスを集める。今も別ファイルとして在る旧パスは含めない', () => {
    const h = new PathHistory(
      ['packages/{a => b}/x.ts', 'packages/{a => b}/y.ts'],
      exists('packages/b/x.ts', 'packages/b/y.ts', 'packages/a/y.ts'),
    );
    const s = h.expandTargets(['packages/b/']);
    expect(s.exact).toEqual(expect.arrayContaining(['packages/b', 'packages/a/x.ts', 'packages/{a => b}/x.ts']));
    expect(s.exact).not.toContain('packages/a/y.ts');
    expect(h.expandTargets(['packages/trail-activity/src']).prefixes).toEqual(
      expect.arrayContaining(['packages/trail-activity/src', 'packages/trail-core/src']),
    );
  });
});
