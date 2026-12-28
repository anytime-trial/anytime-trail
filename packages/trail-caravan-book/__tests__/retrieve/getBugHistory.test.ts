import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import { getBugHistory } from '../../src/retrieve/getBugHistory';

const logger = { info: jest.fn(), error: jest.fn() };

function makeTmpPath() {
  return path.join(os.tmpdir(), `gbc-test-${process.pid}-${Date.now()}.db`);
}

const NOW = '2026-06-01T00:00:00.000Z';

async function openSeededDb() {
  const tmpPath = makeTmpPath();
  const { db, close } = await openCaravanBookDb(tmpPath);

  const insertBugFix = (
    id: string, sha: string, pkg: string, cat: string, subject: string,
    body: string, introduced: string | null, files: string, at: string,
  ) => {
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          body_excerpt, affected_file_paths_json, introduced_commit_sha,
          committed_at, recorded_at, workspace)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'test-repo')`,
      [id, sha, pkg, cat, subject, body, files, introduced, at, NOW],
    );
  };
  insertBugFix(
    'bf1', 'abc1234def', 'web-app', 'logic', 'login crashes with 500',
    '原因: auth.ts が null セッションを参照。採った方針: 早期リターン追加。',
    'intro789abc', '["packages/web-app/src/auth.ts"]', '2026-05-30T00:00:00.000Z',
  );
  insertBugFix(
    'bf2', 'ddd5678eee', 'web-app', 'logic', 'another bug in auth flow',
    '', null, '["packages/web-app/src/auth.ts"]', '2026-05-20T00:00:00.000Z',
  );

  return {
    db, insertBugFix,
    close: () => {
      close();
      try { fs.unlinkSync(tmpPath); } catch (_) {}
    },
  };
}

describe('getBugHistory', () => {
  test('commit_sha prefix resolves a full entry with all causal fields', async () => {
    const { db, close } = await openSeededDb();

    const result = getBugHistory({ db, logger, commit_sha: 'abc1234', detail: 'full' });

    expect(result).toHaveLength(1);
    const [entry] = result;
    expect(entry.bug_fix_id).toBe('bf1');
    expect(entry.subject).toBe('login crashes with 500');
    expect(entry.why).toContain('早期リターン追加');
    expect(entry.introduced_commit_sha).toBe('intro789abc');
    expect(entry.recurrence).toEqual({ same_category_count: 1, same_file_bug_count: 1 });

    close();
  }, 30000);

  test('file_path and query resolve entries; empty causal fields are explicit nulls', async () => {
    const { db, close } = await openSeededDb();

    const byFile = getBugHistory({ db, logger, file_path: 'packages/web-app/src/auth.ts' });
    expect(byFile).toHaveLength(2);
    expect(byFile[0].commit_sha).toBe('abc1234def');

    const byQuery = getBugHistory({ db, logger, query: 'another auth', detail: 'full' });
    expect(byQuery).toHaveLength(1);
    expect(byQuery[0].why).toBeNull();
    expect(byQuery[0].introduced_commit_sha).toBeNull();

    close();
  }, 30000);

  test('file_path は完全一致 or dir prefix のみ（auth.ts が auth.tsx に誤ヒットしない）', async () => {
    const { db, close } = await openSeededDb();

    // auth.tsx だけを触った別のバグ修正を足す
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          body_excerpt, affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES ('bf3', 'fff9999aaa', 'web-app', 'logic', 'tsx bug', '',
               '["packages/web-app/src/auth.tsx"]', ?, ?, 'test-repo')`,
      [NOW, NOW],
    );

    const byFile = getBugHistory({ db, logger, file_path: 'packages/web-app/src/auth.ts' });
    expect(byFile.map((entry) => entry.commit_sha)).toEqual(['abc1234def', 'ddd5678eee']);

    // dir prefix は一致する
    const byDir = getBugHistory({ db, logger, file_path: 'packages/web-app/src', limit: 5 });
    expect(byDir).toHaveLength(3);
    expect(getBugHistory({ db, logger, file_path: 'packages/web-app/src/' })).toEqual(byDir);

    close();
  }, 30000);

  test('条件なしは新しい順、該当なしは空配列', async () => {
    const { db, close } = await openSeededDb();

    expect(getBugHistory({ db, logger }).map((entry) => entry.bug_fix_id)).toEqual(['bf1', 'bf2']);
    expect(getBugHistory({ db, logger, query: '存在しない症状キーワード' })).toEqual([]);

    close();
  }, 30000);

  test('summary は再発 SQL を実行せず、why と recurrence を省略する', async () => {
    const { db, close } = await openSeededDb();
    const exec = jest.spyOn(db, 'exec');
    try {
      const [entry] = getBugHistory({ db, logger });
      expect(entry).not.toHaveProperty('why');
      expect(entry).not.toHaveProperty('recurrence');
      expect(exec).toHaveBeenCalledTimes(1);
    } finally {
      exec.mockRestore();
      close();
    }
  });

  test('full の既定は 3 件で、本文は先頭 500 字に省略記号を添える', async () => {
    const { db, insertBugFix, close } = await openSeededDb();
    try {
      insertBugFix('bf3', 'sha3', 'web-app', 'logic', 'long body', 'あ'.repeat(501), null, '[]', NOW);
      insertBugFix('bf4', 'sha4', 'web-app', 'logic', 'later fix', '', null, '[]', '2026-06-02T00:00:00Z');
      const full = getBugHistory({ db, logger, detail: 'full' });
      expect(full.map((entry) => entry.bug_fix_id)).toEqual(['bf4', 'bf3', 'bf1']);
      expect(full[1].why).toBe('あ'.repeat(500) + '…');
    } finally {
      close();
    }
  });

  test('LIKE の特殊文字をリテラルとして扱い、全条件を AND で適用する', async () => {
    const { db, insertBugFix, close } = await openSeededDb();
    try {
      insertBugFix('literal', 'x_%sha', 'web-app', 'logic', '50% auth_timeout', '', null, '["src/a_%/f.ts"]', NOW);
      insertBugFix('percent', 'x_%alt', 'web-app', 'logic', '50x auth_timeout', '', null, '["src/a_%/f.ts"]', NOW);
      insertBugFix('underscore', 'x_%other', 'web-app', 'logic', '50% authXtimeout', '', null, '["src/a_%/f.ts"]', NOW);
      insertBugFix('other-path', 'x_%file', 'web-app', 'logic', '50% auth_timeout', '', null, '["src/abc/f.ts"]', NOW);
      insertBugFix('other-sha', 'xABsha', 'web-app', 'logic', '50% auth_timeout', '', null, '["src/a_%/f.ts"]', NOW);
      insertBugFix('other-package', 'x_%pkg', 'web-app-extra', 'logic', '50% auth_timeout', '', null, '["src/a_%/f.ts"]', NOW);
      insertBugFix('other-category', 'x_%cat', 'web-app', 'regression', '50% auth_timeout', '', null, '["src/a_%/f.ts"]', NOW);
      const entries = getBugHistory({
        db, logger, commit_sha: 'x_%', file_path: 'src/a_%/', query: ' 50%\tauth_timeout ',
        package: 'web-app', category: 'logic', limit: 20,
      });
      expect(entries.map((entry) => entry.bug_fix_id)).toEqual(['literal']);
    } finally {
      close();
    }
  });

  test('同一ファイルの再発を数える SQL の例外を伝播する', async () => {
    const { db, close } = await openSeededDb();
    const exec = db.exec.bind(db);
    const spy = jest.spyOn(db, 'exec').mockImplementationOnce(exec).mockImplementation((sql, params) => {
      if (sql.includes('json_each')) throw new Error('recurrence query failed');
      return exec(sql, params);
    });
    try {
      expect(() => getBugHistory({ db, logger, detail: 'full' })).toThrow('recurrence query failed');
    } finally {
      spy.mockRestore();
      close();
    }
  });

  test('影響ファイル JSON が壊れた行はログに残し、他の修正履歴も返す', async () => {
    const { db, close } = await openSeededDb();
    const error = jest.fn();
    try {
      db.pragma('ignore_check_constraints = ON');
      db.run("UPDATE caravan_bug_fixes SET affected_file_paths_json = '[' WHERE id = 'bf1'");
      const entries = getBugHistory({ db, logger: { ...logger, error }, detail: 'full' });
      expect(entries.map((entry) => entry.bug_fix_id)).toEqual(['bf1', 'bf2']);
      expect(entries[0].affected_file_paths).toEqual([]);
      expect(entries[1].recurrence?.same_file_bug_count).toBe(0);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining('bug_fix=bf1'));
    } finally {
      close();
    }
  });
});
