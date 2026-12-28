/**
 * grounding.cjs の指示の台帳（flightRecord）の読み先のリグレッションテスト。
 * 旧版が activity.db に残した記録は旧名の表にあり、表名を固定すると 0 件と報告される。
 */
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let ws;
beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'grounding-instructions-'));
  fs.mkdirSync(path.join(ws, '.anytime', 'trail', 'db'), { recursive: true });
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

/** 指示 n 件（各 2 セッション）を持つ DB を作る。prefix は表名の接頭辞。 */
function writeDb(name, prefix, n) {
  const db = new DatabaseSync(path.join(ws, '.anytime', 'trail', 'db', name));
  db.exec(`CREATE TABLE ${prefix}instructions (id TEXT PRIMARY KEY, summary TEXT, started_at TEXT, closed_at TEXT)`);
  db.exec(`CREATE TABLE ${prefix}instruction_sessions (session_id TEXT PRIMARY KEY, instruction_id TEXT)`);
  for (let i = 0; i < n; i++) {
    db.prepare(`INSERT INTO ${prefix}instructions VALUES (?, 's', ?, NULL)`).run(`i${i}`, new Date().toISOString());
    for (const k of ['a', 'b']) db.prepare(`INSERT INTO ${prefix}instruction_sessions VALUES (?, ?)`).run(`${k}${i}`, `i${i}`);
  }
  db.close();
}

function flightRecord() {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'grounding.cjs')], { cwd: ws, encoding: 'utf-8', timeout: 60000 });
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout).flightRecord;
}

describe('grounding: 指示の台帳', () => {
  it('旧版の記録しか無ければ、旧名の表から数える', () => {
    writeDb('activity.db', '', 2);
    writeDb('caravan-book.db', 'caravan_', 0);
    const fr = flightRecord();
    expect(fr.source).toBe('trail(legacy)');
    expect(fr.instructions).toMatchObject({ declaredTotal: 2, started30d: 2, multiSessionInstructions: 2 });
  });

  it('両方にあれば caravan-book.db だけを数え、旧版の件数は参考値で出す', () => {
    writeDb('activity.db', '', 2);
    writeDb('caravan-book.db', 'caravan_', 3);
    const fr = flightRecord();
    expect(fr.source).toBe('trail-caravan-book');
    expect(fr.residualTrail).toEqual({ instructions: 2 });
    expect(fr.instructions.declaredTotal).toBe(3);
  });
});
