import { toLimitedResponse } from '../../tools/limitedResponse';

describe('toLimitedResponse', () => {
  test('page が申告した理由を打ち切りの前に並べて引き継ぐ（K9）', () => {
    const excluded = { kind: 'missing_files_excluded', unit: 'bug_fixes', count: 2 } as const;
    const res = toLimitedResponse({ items: ['a'], total: 3, incomplete: [excluded] }, 'bug_fixes');
    expect(res.incomplete).toEqual([excluded, { kind: 'truncated_by_limit', unit: 'bug_fixes', returned: 1, total: 3 }]);
  });

  test('申告も打ち切りも無ければ incomplete を付けない', () => {
    expect(toLimitedResponse({ items: ['a'], total: 1 }, 'bug_fixes')).toEqual({ items: ['a'] });
  });
});
