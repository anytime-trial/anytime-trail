import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { handleEvaluateReverseSpec } from '../../tools/evaluateReverseSpec';

// 公開版（@anytime-trial/markdown-eval-core）をモックせずに呼び、ツールが返す形を確かめる。
describe('handleEvaluateReverseSpec（公開版をそのまま呼ぶ）', () => {
  let candidateDir: string;

  beforeEach(() => {
    candidateDir = mkdtempSync(join(tmpdir(), 'eval-reverse-spec-'));
    mkdirSync(join(candidateDir, '_eval'));
    writeFileSync(
      join(candidateDir, '01.ja.md'),
      '# A\n\n```\n# not heading\n```\n本文 alpha\n',
    );
    writeFileSync(join(candidateDir, '_eval', 'e.ja.md'), '# E\n');
    writeFileSync(join(candidateDir, 'new.ja.md'), '# N\n');
  });

  afterEach(() => {
    rmSync(candidateDir, { recursive: true, force: true });
  });

  test('ペア・片側だけの文書・件数を返し、読めなかった文書が無ければ unreadable は空', async () => {
    const result = await handleEvaluateReverseSpec({
      goldenFiles: [
        { relativePath: '01.ja.md', content: '# A\n本文 alpha\n' },
        { relativePath: '02.ja.md', content: '# B\n' },
        { relativePath: '_eval/e.ja.md', content: '# E\n' },
      ],
      candidateDir,
    });

    expect(result.pairs.map((p) => p.file)).toEqual(['01.ja.md']);
    expect(result.unmatched).toEqual({ reference: ['02.ja.md'], candidate: ['new.ja.md'] });
    expect(result.unreadable).toEqual([]);
    // golden_count は、除外（既定の _eval/**）で絞った後の件数。
    expect(result.meta.golden_count).toBe(2);
    expect(result.meta.candidate_count).toBe(2);
  });

  test('コードフェンスの中の # を見出しに数えない', async () => {
    const result = await handleEvaluateReverseSpec({
      goldenFiles: [{ relativePath: '01.ja.md', content: '# A\n本文 alpha\n' }],
      candidateDir,
    });

    // フェンス内の `# not heading` を candidate の見出しに数えると、design は 1 にならない。
    expect(result.pairs[0].heuristic.design).toBe(1);
  });

  test('golden のコードフェンスの中の # を、欠けた見出しに数えない', async () => {
    const result = await handleEvaluateReverseSpec({
      goldenFiles: [
        { relativePath: '01.ja.md', content: '# A\n\n```\n# only in fence\n```\n本文 alpha\n' },
      ],
      candidateDir,
    });

    expect(result.pairs[0].heuristic.completeness).toBe(1);
  });

  test('先頭に ./ を付けた relativePath の golden は、結果のどこにも出ない', async () => {
    const result = await handleEvaluateReverseSpec({
      goldenFiles: [{ relativePath: './01.ja.md', content: '# A\n本文 alpha\n' }],
      candidateDir,
    });

    expect(result.pairs).toEqual([]);
    expect(result.unmatched.reference).toEqual([]);
    expect(result.meta.golden_count).toBe(0);
  });

  test('candidateDir の外を指すリンクは読まず、ペアにもしない', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'eval-reverse-spec-outside-'));
    try {
      writeFileSync(join(outside, 'secret.ja.md'), '# SECRET\n');
      symlinkSync(join(outside, 'secret.ja.md'), join(candidateDir, 'link.ja.md'));

      const result = await handleEvaluateReverseSpec({
        goldenFiles: [{ relativePath: 'link.ja.md', content: '# L\n' }],
        candidateDir,
      });

      expect(result.pairs).toEqual([]);
      // リンクは candidate として列挙されないので、golden だけにある文書として返る。
      expect(result.unmatched.reference).toEqual(['link.ja.md']);
      expect(result.unreadable).toEqual([]);
      expect(JSON.stringify(result)).not.toContain('SECRET');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
