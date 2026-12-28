import { deriveJudgmentLog } from '../deriveJudgmentLog';
import { parseJudgmentLog } from '../parseJudgmentLog';

// レビュー指摘の取り込み（spec 31.trail/24 §8）

const S = '11111111-1111-4111-8111-111111111111';
const PATH = '/docs/records/tasks/TASK-20261228-x/log.md';

function derive(...blocks: string[][]) {
  const text = blocks
    .map((items, i) => [`## 2026-12-28 0${i}:00 レビュー記録`, '', `セッション ID: ${S}（時刻は UTC）`, '', ...items, ''].join('\n'))
    .join('\n');
  const parsed = parseJudgmentLog(text, PATH);
  const d = deriveJudgmentLog(parsed, { indexSummary: null });
  if (d === null) throw new Error('not derived');
  return { d, findings: d.reviews.flatMap((r) => r.findings), warnings: [...parsed.warnings, ...d.warnings] };
}

const F1 = [
  '- 指摘: #1 null 参照（warn、logic、`packages/a/src/foo.ts:12`、合意: Codex が挙げ、Claude が confirm）',
  '  - 問題: 未ログイン時に落ちる',
  '  - 提案: 早期 return する',
];
const F2 = ['- 指摘: #2 関数（長い）の分割（info、design、`src/bar.ts:40-44`、係争: 見送り）', '  - 判定: 1 か所だけ'];

describe('指摘型', () => {
  it('重大度・カテゴリ・パス・行・問題・提案を読む', () => {
    const { d, findings, warnings } = derive([...F1, ...F2]);
    expect(warnings).toEqual([]);
    expect(d.reviews).toHaveLength(1);
    expect(d.reviews[0]).toMatchObject({ sessionId: S, reviewedAt: '2026-12-28T00:00:00.000Z', reviewer: 'claude+codex' });
    expect(findings[0]).toMatchObject({
      number: 1, severity: 'warn', category: 'logic', path: 'packages/a/src/foo.ts', lineStart: 12, lineEnd: null,
      text: 'null 参照\n\n未ログイン時に落ちる', suggestion: '早期 return する', disposition: null, commitSha: null,
    });
    expect(findings[1]).toMatchObject({ number: 2, lineStart: 40, lineEnd: 44, text: '関数（長い）の分割\n\n判定: 1 か所だけ' });
  });

  it('パスの補足・行番号の省略・未検証・値域外のカテゴリを許す', () => {
    const { findings } = derive([
      '- 指摘: #3 旧名が残る（warn、spec、`spec/a.ja.md:77`（docs リポジトリ）、合意: Claude が挙げた）',
      '- 指摘: #4 検証が無い（info、testing、`src/index.ts`、未検証: Claude が挙げた）',
    ]);
    expect(findings.map((f) => [f.path, f.lineStart, f.category])).toEqual([
      ['spec/a.ja.md', 77, 'spec'],
      ['src/index.ts', null, 'other'],
    ]);
  });

  it('重大度かパスを読めない行は指摘にせず警告する', () => {
    const { findings, warnings } = derive(['- 指摘: #1 何か（重大、logic、`a.ts:1`、合意: x）', '- 指摘: 番号なし']);
    expect(findings).toEqual([]);
    expect(warnings.map((w) => w.kind)).toEqual(['unreadable_finding', 'unreadable_finding']);
  });
});

it('動的ルートのパスを読む', () => {
  const { findings, warnings } = derive([
    '- 指摘: #1 色（warn、a11y、`packages/web/src/app/[locale]/press/press.module.css:3`、合意: x）',
    '- 指摘: #2 型（warn、logic、`packages/web/src/app/[[...slug]]/page.tsx`、合意: x）',
  ]);
  expect(warnings).toEqual([]);
  expect(findings.map((f) => f.path)).toEqual([
    'packages/web/src/app/[locale]/press/press.module.css',
    'packages/web/src/app/[[...slug]]/page.tsx',
  ]);
});

it('読めない指摘の番号を後で参照しても、前のレビューの同じ番号の指摘には付けない', () => {
  const { findings, warnings } = derive(F1, ['- 指摘: #1 別件（warn、logic、パスなし、合意: x）', '- 決定: 指摘 #1 を直した（abc1234）']);
  expect(findings.map((f) => [f.number, f.disposition])).toEqual([[1, null]]);
  expect(warnings.map((w) => w.kind)).toEqual(['unreadable_finding', 'unreadable_finding']);
});

it.each([['abcdefa', 'abcdefa'], ['ABC1234', 'abc1234'], ['20261222', null]])('括弧の中の %s をコミット %s と読む', (word, sha) => {
  expect(derive(F1, [`- 決定: 指摘 #1 を直した（${word}）`]).findings[0]).toMatchObject({ disposition: 'fixed', commitSha: sha });
});

describe('行型', () => {
  it('決定・却下・残りを、対処の状態つきの指摘にする', () => {
    const { findings, warnings } = derive([
      '- 決定: レビュー指摘（warn、`src/foo.ts:12`）の null 参照を直した（abc1234）。理由: 落ちるため',
      '- 却下: レビュー指摘（info、`src/bar.ts:40`）の関数分割。理由: 1 か所',
      '- 残り: マージ前レビュー指摘（info、spec/90.skill/x.ja.md:8）の命名',
    ]);
    expect(warnings).toEqual([]);
    expect(findings.map((f) => [f.severity, f.path, f.lineStart, f.disposition, f.commitSha, f.category])).toEqual([
      ['warn', 'src/foo.ts', 12, 'fixed', 'abc1234', 'other'],
      ['info', 'src/bar.ts', 40, 'dismissed', null, 'other'],
      ['info', 'spec/90.skill/x.ja.md', 8, 'deferred', null, 'other'],
    ]);
    expect(findings[0].text).toBe('null 参照を直した（abc1234）。理由: 落ちるため');
  });

  it('括弧と本文をつなぐ助詞と読点を、本文に残さない', () => {
    const { findings } = derive(
      ['の、漏れを直した', '、漏れを直した', 'を受け、漏れを直した', 'に対し、漏れを直した', ' 漏れを直した'].map(
        (after) => `- 決定: レビュー指摘（warn、\`src/a.ts:1\`）${after}`,
      ),
    );
    expect(findings.map((f) => f.text)).toEqual(Array(5).fill('漏れを直した'));
  });

  it('番号つきで、番号の指摘が前に無ければ新しい指摘にし、後から番号で参照できる', () => {
    const { findings } = derive(
      ['- 残り: レビュー指摘 #1（error、`src/a.ts:1`）の検査'],
      ['- レビュー対処: #1 → ABCDEF1'],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ disposition: 'fixed', commitSha: 'abcdef1', resolvedAt: '2026-12-28T01:00:00.000Z' });
  });

  it('前の指摘と番号が同じでもパスが違えば、別のレビューの指摘として扱う', () => {
    const { findings } = derive(F1, ['- 決定: レビュー指摘 #1（info、`src/other.ts:3`）を直した（abc1234）']);
    expect(findings.map((f) => [f.path, f.disposition])).toEqual([
      ['packages/a/src/foo.ts', null],
      ['src/other.ts', 'fixed'],
    ]);
  });

  it('指摘の書式で始まるのに読めない行と、前に無い番号を指す行は警告し、ただの散文は警告しない', () => {
    const { findings, warnings } = derive([
      '- 決定: レビュー指摘（warn 13 件、info 3 件）を直した（62521a53f）',
      '- 決定: マージ前レビューの指摘なし（code-reviewer）',
      '- 残り: 指摘 #8（範囲外）は直していない',
    ]);
    expect(findings).toEqual([]);
    expect(warnings.map((w) => w.kind)).toEqual(['unreadable_finding', 'unreadable_finding']);
  });
});

describe('番号での参照', () => {
  it('範囲と列挙で、対処の状態を付ける', () => {
    const three = ['- 指摘: #3 a（info、perf、`src/c.ts:1`、合意: x）'];
    const { findings } = derive([...F1, ...F2, ...three], ['- 決定: 指摘 #1〜#2 を直した（a15294f）', '- 却下: レビュー指摘 #3。理由: 判定のとおり']);
    expect(findings.map((f) => [f.number, f.disposition, f.commitSha])).toEqual([
      [1, 'fixed', 'a15294f'], [2, 'fixed', 'a15294f'], [3, 'dismissed', null],
    ]);
  });

  it('残りは、済んだ指摘を未了へ戻さない', () => {
    const { findings } = derive(F1, ['- 決定: レビュー指摘 #1 を直した（a15294f）', '- 残り: 指摘 #1 と #2 の実機での確認']);
    expect(findings[0]).toMatchObject({ disposition: 'fixed', commitSha: 'a15294f' });
  });

  it('見送ったと書いた決定は却下にし、日付はコミットと読まない', () => {
    const { findings } = derive([...F1, ...F2], ['- 決定: 指摘 #1 は見送った。理由: 範囲外', '- 決定: 指摘 #2 を直した（20261222 の版）']);
    expect(findings.map((f) => [f.disposition, f.commitSha])).toEqual([['dismissed', null], ['fixed', null]]);
  });

  it('別案の却下は、指摘の却下にしない', () => {
    const { findings } = derive(F1, ['- 却下: #1 への対処として消す案。理由: 残るため']);
    expect(findings[0].disposition).toBeNull();
  });

  it('番号の指摘が無いレビュー対処は、DB の指摘 ID として渡す', () => {
    const { d } = derive(['- レビュー対処: #9 → abc1234']);
    expect(d.reviewAddresses).toHaveLength(1);
    expect(d.reviews).toEqual([]);
  });
});
