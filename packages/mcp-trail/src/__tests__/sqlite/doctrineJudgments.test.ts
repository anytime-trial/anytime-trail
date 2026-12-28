import BetterSqlite3, { type Database } from 'better-sqlite3';
import {
  ensureDoctrineJudgmentsTable,
  listDoctrineJudgmentsBySession,
} from '../../sqlite/doctrineJudgments';
import { insertJudgmentRow, setHumanDecision, type JudgmentRowInput } from '../helpers/judgmentFixtures';
import type { CitationApproval, ResolvedCitation } from '../../doctrine/resolveCitations';

function resolvedCitation(resolved = true, approval: CitationApproval = 'canon'): ResolvedCitation {
  return {
    docPath: '/docs/spec/92.doctrine/principles.ja.md',
    section: 'エラー処理',
    quote: 'ゲートは fail-closed、記録は fail-open とする。',
    resolved,
    reason: resolved ? 'ok' : 'quote_not_found',
    approval: resolved ? approval : 'unknown',
  };
}

function judgment(overrides: Partial<JudgmentRowInput> = {}): JudgmentRowInput {
  return {
    sessionId: 'session-1',
    subject: 'doctrine-judgment 機能仕様書の What 承認',
    judgment: 'approve',
    coverage: 'covered',
    citations: [resolvedCitation()],
    instructionId: 'instr-test',
    ...overrides,
  };
}

describe('doctrineJudgments', () => {
  let db: Database;

  beforeEach(() => {
    db = new BetterSqlite3(':memory:');
    ensureDoctrineJudgmentsTable(db);
  });

  afterEach(() => {
    db.close();
  });

  it('gate 列を持たない旧スキーマの DB へ冪等に列追加する', () => {
    const legacy = new BetterSqlite3(':memory:');
    legacy.exec(`CREATE TABLE caravan_doctrine_judgments (
      id INTEGER PRIMARY KEY,
      session_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      agent_judgment TEXT NOT NULL,
      coverage TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      citation_count INTEGER NOT NULL DEFAULT 0,
      resolved_count INTEGER NOT NULL DEFAULT 0,
      human_decision TEXT,
      judged_at TEXT NOT NULL,
      decided_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (session_id, subject)
    )`);
    legacy
      .prepare(
        `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at)
         VALUES ('s', '旧行', 'approve', 'covered', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
      )
      .run();

    ensureDoctrineJudgmentsTable(legacy);
    ensureDoctrineJudgmentsTable(legacy);

    const columns = (
      legacy.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(columns).toEqual(
      expect.arrayContaining(['gate_verdict', 'gate_reasons_json', 'delegated_at']),
    );
    // 新規 DB と移行 DB で列順まで一致させる（ALTER は必ず末尾へ足すため、CREATE 側も
    // 追加列を末尾に置く。食い違うと SELECT * の列位置が経路で変わる）
    const fresh = new BetterSqlite3(':memory:');
    ensureDoctrineJudgmentsTable(fresh);
    const freshColumns = (
      fresh.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(columns).toEqual(freshColumns);
    fresh.close();
    const rows = legacy
      .prepare(`SELECT subject, gate_verdict, delegated_at FROM caravan_doctrine_judgments`)
      .all();
    expect(rows).toEqual([{ subject: '旧行', gate_verdict: null, delegated_at: null }]);
    // 列名・列順だけでなく制約も見る。ALTER 側の CHECK 式が CREATE 側から
    // 剥がれると、移行 DB だけが不正な値を受理する状態になる
    expect(() =>
      legacy.exec(`UPDATE caravan_doctrine_judgments SET delegated_at = 'garbage'`),
    ).toThrow(/CHECK constraint failed/);
    legacy.close();
  });

  describe('listDoctrineJudgmentsBySession', () => {
    it('対象セッションの判断だけを judged_at 昇順で返す', () => {
      insertJudgmentRow(db, {
        ...judgment({ subject: '後' }),
        judgedAt: '2026-08-02T02:00:00.000Z',
      });
      insertJudgmentRow(db, {
        ...judgment({ subject: '先' }),
        judgedAt: '2026-08-02T01:00:00.000Z',
      });
      insertJudgmentRow(db, {
        ...judgment({ subject: '別セッション', sessionId: 'session-2' }),
      });

      const rows = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(rows.map((r) => r.subject)).toEqual(['先', '後']);
      expect(rows[0]?.sessionId).toBe('session-1');
    });

    it('log.md 由来の行（model_id・tool_name・action_scope が NULL）も読む', () => {
      insertJudgmentRow(db, { ...judgment(), instructionId: 'TASK-20261221-x' });

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row).toMatchObject({ instructionId: 'TASK-20261221-x', modelId: null, toolName: null, actionScope: null, gateInputs: null, parseError: null });
    });

    it('引用・ゲート判定・人の判断を復元する', () => {
      insertJudgmentRow(db, {
        ...judgment(),
        gate: { verdict: 'escalate', reasons: ['no_canon_citation'] },
      });
      setHumanDecision(db, { sessionId: 'session-1', subject: judgment().subject }, 'modified');

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row?.citations).toEqual([resolvedCitation()]);
      expect(row?.gateVerdict).toBe('escalate');
      expect(row?.gateReasons).toEqual(['no_canon_citation']);
      expect(row?.humanDecision).toBe('modified');
      expect(row?.decidedAt).not.toBeNull();
      expect(row?.parseError).toBeNull();
    });

    it('ゲート未評価の記録は verdict null・理由なしで返す', () => {
      insertJudgmentRow(db, judgment());

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row?.gateVerdict).toBeNull();
      expect(row?.gateReasons).toEqual([]);
      expect(row?.humanDecision).toBeNull();
    });

    it('配列でない citations_json はレコードを落とさず parseError を立てる', () => {
      // json_valid の CHECK は通るが形が違う値（外部書込・スキーマ変更の取りこぼし）。
      // JSON.parse は成功するため、パース可否だけの防御では素通りする
      insertJudgmentRow(db, judgment());
      db.prepare(
        `UPDATE caravan_doctrine_judgments SET citations_json = '"not-an-array"' WHERE session_id = ?`,
      ).run('session-1');

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row?.subject).toBe('doctrine-judgment 機能仕様書の What 承認');
      expect(row?.citations).toEqual([]);
      expect(row?.parseError).not.toBeNull();
    });

    it('不正な JSON を持つ旧 DB（CHECK なし）でもレコードを落とさない', () => {
      // 現行スキーマは json_valid の CHECK を持つが、CHECK 導入前に書かれた行は
      // 素通りしている可能性がある
      const legacy = new BetterSqlite3(':memory:');
      legacy.exec(`CREATE TABLE caravan_doctrine_judgments (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        agent_judgment TEXT NOT NULL,
        coverage TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        citation_count INTEGER NOT NULL DEFAULT 0,
        resolved_count INTEGER NOT NULL DEFAULT 0,
        human_decision TEXT,
        judged_at TEXT NOT NULL,
        decided_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (session_id, subject)
      )`);
      legacy
        .prepare(
          `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, citations_json, judged_at, created_at, updated_at)
           VALUES ('s', '旧行', 'approve', 'covered', '{壊れた JSON', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
        )
        .run();

      const [row] = listDoctrineJudgmentsBySession(legacy, 's');

      expect(row?.subject).toBe('旧行');
      expect(row?.citations).toEqual([]);
      expect(row?.parseError).not.toBeNull();
      legacy.close();
    });

    it('判断が 0 件のセッションは空配列を返す（例外にしない）', () => {
      expect(listDoctrineJudgmentsBySession(db, 'session-none')).toEqual([]);
    });

    it('テーブルが無い DB では空配列を返す（提示のために作らない）', () => {
      const empty = new BetterSqlite3(':memory:');
      expect(listDoctrineJudgmentsBySession(empty, 'session-1')).toEqual([]);
      expect(
        empty
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
          .all('caravan_doctrine_judgments'),
      ).toEqual([]);
      empty.close();
    });

    it('judged_at が同じ判断は id 順に返す', () => {
      const judgedAt = '2026-08-02T01:00:00.000Z';
      insertJudgmentRow(db, { ...judgment({ subject: '1 件目' }), judgedAt });
      insertJudgmentRow(db, { ...judgment({ subject: '2 件目' }), judgedAt });

      expect(listDoctrineJudgmentsBySession(db, 'session-1').map((r) => r.subject)).toEqual(['1 件目', '2 件目']);
    });

    it('指示・対象ツール・操作要約の列が無い旧 DB では、3 つを null で返す', () => {
      insertJudgmentRow(db, judgment());
      for (const column of ['instruction_id', 'tool_name', 'action_scope']) {
        db.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN ${column}`);
      }

      expect(listDoctrineJudgmentsBySession(db, 'session-1')[0]).toMatchObject({
        instructionId: null,
        toolName: null,
        actionScope: null,
      });
    });

    it('gate 列が無い旧 DB でも列を追加せず NULL として読む', () => {
      const legacy = new BetterSqlite3(':memory:');
      legacy.exec(`CREATE TABLE caravan_doctrine_judgments (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        agent_judgment TEXT NOT NULL,
        coverage TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        citation_count INTEGER NOT NULL DEFAULT 0,
        resolved_count INTEGER NOT NULL DEFAULT 0,
        human_decision TEXT,
        judged_at TEXT NOT NULL,
        decided_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (session_id, subject)
      )`);
      legacy
        .prepare(
          `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at)
           VALUES ('s', '旧行', 'approve', 'covered', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
        )
        .run();

      const [row] = listDoctrineJudgmentsBySession(legacy, 's');

      expect(row?.gateVerdict).toBeNull();
      expect(row?.gateReasons).toEqual([]);
      const columns = (
        legacy.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(columns).not.toContain('gate_verdict');
      legacy.close();
    });
  });
});
