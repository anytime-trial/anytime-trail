import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { insertApprovalEntryRow, insertInstructionRow, insertJudgmentRow } from '../../__tests__/helpers/judgmentFixtures';
import { handleListInstructionJudgments } from '../listInstructionJudgments';
describe('handleListInstructionJudgments', () => {
  let root: string;
  let dbPath: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'instruction-judgments-'));
    dbPath = path.join(root, '.anytime', 'trail', 'db', 'caravan-book.db');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
  it('returns summary and judgments without writing', async () => {
    const db = new BetterSqlite3(dbPath);
    const instructionId = 'TASK-20261221-work';
    insertInstructionRow(db, { id: instructionId, sessionIds: ['s'], summary: 'Requested work', workspacePath: root });
    insertJudgmentRow(db, { sessionId: 's', subject: 'scope', instructionId, judgment: 'approve', coverage: 'silent', citations: [], toolName: 'upload_doc', actionScope: 'Requested work' });
    db.close();
    const before = fs.readFileSync(dbPath);
    const result = await handleListInstructionJudgments({ instruction_id: instructionId, workspacePath: root });
    expect(result).toMatchObject({ instructionId, summary: 'Requested work', sourceErrors: [], judgments: [expect.objectContaining({ instructionId, toolName: 'upload_doc', actionScope: 'Requested work' })] });
    expect(fs.readFileSync(dbPath)).toEqual(before);
  });
  it('reports a missing database without creating it', async () => {
    const result = await handleListInstructionJudgments({ instruction_id: 'missing', workspacePath: root });
    expect(result.judgments).toEqual([]);
    expect(result.summary).toBeNull();
    expect(result.sourceErrors.join()).toContain('caravan-book.db');
    expect(fs.existsSync(dbPath)).toBe(false);
  });
  it('reports missing tables without migrating them', async () => {
    new BetterSqlite3(dbPath).close();
    const before = fs.readFileSync(dbPath);
    const result = await handleListInstructionJudgments({ instruction_id: 'missing', workspacePath: root });
    expect(result.judgments).toEqual([]);
    expect(result.summary).toBeNull();
    expect(result.sourceErrors.join()).toContain('caravan_doctrine_judgments');
    expect(fs.readFileSync(dbPath)).toEqual(before);
  });
  it('判断として取り込めなかった承認を、場所と本文つきで返す', async () => {
    const db = new BetterSqlite3(dbPath);
    const instructionId = 'TASK-20261221-work';
    insertInstructionRow(db, { id: instructionId, sessionIds: ['s'], summary: 'w', workspacePath: root });
    insertJudgmentRow(db, { sessionId: 's', subject: 'scope', instructionId, judgment: 'approve', coverage: 'silent', citations: [] });
    insertApprovalEntryRow(db, { taskId: instructionId, body: 'scope（人: 承認）。ok', lineNo: 3 });
    insertApprovalEntryRow(db, { taskId: instructionId, body: '「進めて」と返された', lineNo: 9 });
    insertApprovalEntryRow(db, { taskId: 'TASK-20261221-other', body: '別のタスク', lineNo: 4 });
    db.close();
    const result = await handleListInstructionJudgments({ instruction_id: instructionId, workspacePath: root });
    expect(result.unrecordedApprovals).toEqual([
      { sourcePath: '/docs/TASK-20261221-work/log.md', lineNo: 9, entryAt: '2026-12-21T10:00:00.000Z', body: '「進めて」と返された' },
    ]);
    expect(result.sourceErrors).toEqual([]);
  });
  it('主題が前方一致するだけの承認と、書式の崩れた再承認も返す。括弧の前の空白は取り込み済みとみなす', async () => {
    const db = new BetterSqlite3(dbPath);
    const taskId = 'TASK-20261221-work';
    insertJudgmentRow(db, { sessionId: 's', subject: '設計書', instructionId: taskId, judgment: 'approve', coverage: 'silent', citations: [] });
    const bodies = ['設計書 （人: 承認）。ok', '設計書（人：承認）。ok', '設計書（改訂 2）を「進めて」で承認', '設計書（改訂 3）（人: 承認）。ok'];
    bodies.forEach((body, i) => insertApprovalEntryRow(db, { taskId, body, lineNo: i + 1 }));
    db.close();
    const result = await handleListInstructionJudgments({ instruction_id: taskId, workspacePath: root });
    expect(result.unrecordedApprovals?.map((a) => a.lineNo)).toEqual([2, 3, 4]);
  });
  it('項目表が無ければ unrecordedApprovals は null（0 件と区別する）', async () => {
    const db = new BetterSqlite3(dbPath);
    insertJudgmentRow(db, { sessionId: 's', subject: 'x', instructionId: 'T', judgment: 'approve', coverage: 'silent', citations: [] });
    db.close();
    const result = await handleListInstructionJudgments({ instruction_id: 'T', workspacePath: root });
    expect(result.unrecordedApprovals).toBeNull();
  });
});
