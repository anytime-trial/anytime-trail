import {
  CREATE_INSTRUCTION_INDEXES,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
} from '@anytime-markdown/trail-activity';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../runner';
import { ids, tableExists } from './specSourcesFixture';

// 056: 接頭辞を付ける前の名前で残った指示の表を削除する

const AT = '2026-08-08T00:00:00.000Z';
const LEGACY = ['instruction_sessions', 'instructions'];

describe('migration 056: 旧名の指示の表の削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  /** 指示 1 件とセッション 1 件を持つ表の組を作る */
  function seed(instructions: string, sessions: string, id: string, parent = instructions): void {
    db.execMany(CREATE_INSTRUCTIONS.replaceAll('caravan_instructions', instructions));
    db.execMany(
      CREATE_INSTRUCTION_SESSIONS.replaceAll('caravan_instruction_sessions', sessions).replaceAll(
        'caravan_instructions',
        parent,
      ),
    );
    db.run(
      `INSERT INTO ${instructions} (id, origin_session_id, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      [id, `s-${id}`, AT, AT, AT],
    );
  }

  function addSession(sessions: string, id: string): void {
    db.run(`INSERT INTO ${sessions} (session_id, instruction_id, sequence, declared_at) VALUES (?, ?, 1, ?)`, [
      `s-${id}`,
      id,
      AT,
    ]);
  }

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig056-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db, (version) => version <= 55);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('新旧の名前が両方ある DB では、行の入った旧名の表だけを消す', () => {
    seed('instructions', 'instruction_sessions', 'old');
    addSession('instruction_sessions', 'old');
    seed('caravan_instructions', 'caravan_instruction_sessions', 'new');
    addSession('caravan_instruction_sessions', 'new');

    runMigrations(db);

    expect(LEGACY.filter((t) => tableExists(db, t))).toEqual([]);
    expect(ids(db, 'SELECT id FROM caravan_instructions')).toEqual(['new']);
    expect(ids(db, 'SELECT session_id FROM caravan_instruction_sessions')).toEqual(['s-new']);
    expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
  });

  it('旧名の表しか無い DB（改名待ち）では、何も消さない', () => {
    seed('instructions', 'instruction_sessions', 'old');
    addSession('instruction_sessions', 'old');

    runMigrations(db);

    expect(ids(db, 'SELECT id FROM instructions')).toEqual(['old']);
    expect(ids(db, 'SELECT session_id FROM instruction_sessions')).toEqual(['s-old']);
  });

  it('新名の表が空で、旧名の表に行がある DB では、何も消さず警告を出す', () => {
    seed('instructions', 'instruction_sessions', 'old');
    db.execMany(CREATE_INSTRUCTIONS);
    db.execMany(CREATE_INSTRUCTION_SESSIONS);

    runMigrations(db);

    expect(ids(db, 'SELECT id FROM instructions')).toEqual(['old']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[WARN] trail-caravan-book: migration 056 kept'));
  });

  it('新名のセッションの表だけが空で、旧名側に行がある DB でも、何も消さない', () => {
    seed('instructions', 'instruction_sessions', 'old');
    addSession('instruction_sessions', 'old');
    seed('caravan_instructions', 'caravan_instruction_sessions', 'new');

    runMigrations(db);

    expect(LEGACY.filter((t) => tableExists(db, t))).toEqual(LEGACY);
    expect(ids(db, 'SELECT session_id FROM instruction_sessions')).toEqual(['s-old']);
  });

  it('旧名の表が持っていた索引を、新名の表に作り直す', () => {
    seed('instructions', 'instruction_sessions', 'old');
    for (const sql of CREATE_INSTRUCTION_INDEXES) db.execMany(sql.replace(' ON caravan_', ' ON '));
    seed('caravan_instructions', 'caravan_instruction_sessions', 'new');

    runMigrations(db);

    const indexed = `SELECT tbl_name || '.' || name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_instruction%' ORDER BY 1`;
    expect(ids(db, indexed)).toEqual([
      'caravan_instruction_sessions.idx_instruction_sessions_instruction',
      'caravan_instructions.idx_instructions_started_at',
      'caravan_instructions.idx_instructions_workspace_open',
    ]);
  });

  it.each(['instructions', 'INSTRUCTIONS'])('改名済みの子の表が旧名の %s を参照する DB では、何も消さない', (parent) => {
    seed('instructions', 'caravan_instruction_sessions', 'old', parent);
    addSession('caravan_instruction_sessions', 'old');
    db.execMany(CREATE_INSTRUCTIONS);
    db.run(
      `INSERT INTO caravan_instructions (id, origin_session_id, started_at, created_at, updated_at) VALUES ('new', 's', ?, ?, ?)`,
      [AT, AT, AT],
    );

    runMigrations(db);

    expect(ids(db, 'SELECT id FROM instructions')).toEqual(['old']);
    expect(ids(db, 'SELECT session_id FROM caravan_instruction_sessions')).toEqual(['s-old']);
  });

  it('ほかの表が旧名の instruction_sessions を参照する DB では、何も消さない', () => {
    seed('instructions', 'instruction_sessions', 'old');
    seed('caravan_instructions', 'caravan_instruction_sessions', 'new');
    db.execMany(`CREATE TABLE other (session_id TEXT REFERENCES instruction_sessions(session_id) ON DELETE CASCADE)`);

    runMigrations(db);

    expect(LEGACY.filter((name) => tableExists(db, name))).toEqual(LEGACY);
  });

  it('どちらの表も無い DB でも失敗しない', () => {
    expect(() => runMigrations(db)).not.toThrow();
  });
});
