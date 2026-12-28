import {
  CARAVAN_INSTRUCTION_RENAMES,
  CREATE_DOCTRINE_JUDGMENT_INDEXES,
  CREATE_DOCTRINE_JUDGMENTS,
  CREATE_DOCTRINE_POINT_RESOLUTIONS,
  CREATE_INSTRUCTION_INDEXES,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
  planTableRenames,
} from '@anytime-markdown/trail-activity';

import type { CaravanDbConnection } from '../../db/connection/types';
import type { CaravanLogger } from '../../logger';
import { existingTables } from './clearJudgmentLogDerivedRows';

/**
 * 取り込みが行ごと導出するテーブル。書き手はこの取り込みだけなので、無ければここで作る
 * （DDL の正本は trail-activity の tables.ts。source_path 列も CREATE に含まれる）。
 * `parent` は作る前に在るべき親テーブル。親が無いまま子を作ると、foreign_keys=ON の接続では
 * 子への DELETE が「no such table」で失敗する。
 */
interface TargetTable {
  readonly name: string;
  readonly ddl: readonly string[];
  readonly parent?: string;
}

const TARGET_TABLES: readonly TargetTable[] = [
  { name: 'caravan_instructions', ddl: [CREATE_INSTRUCTIONS, ...indexesOn('caravan_instructions', CREATE_INSTRUCTION_INDEXES)] },
  {
    name: 'caravan_instruction_sessions',
    ddl: [CREATE_INSTRUCTION_SESSIONS, ...indexesOn('caravan_instruction_sessions', CREATE_INSTRUCTION_INDEXES)],
    parent: 'caravan_instructions',
  },
  { name: 'caravan_doctrine_judgments', ddl: [CREATE_DOCTRINE_JUDGMENTS, ...CREATE_DOCTRINE_JUDGMENT_INDEXES] },
  {
    name: 'caravan_doctrine_point_resolutions',
    ddl: [CREATE_DOCTRINE_POINT_RESOLUTIONS],
    parent: 'caravan_doctrine_judgments',
  },
];

function indexesOn(table: string, indexes: readonly string[]): string[] {
  return indexes.filter((sql) => sql.includes(` ON ${table}(`));
}

/**
 * 導出先のテーブルを使える状態にする（冪等）。接頭辞の無い旧名で残っていれば改名し、無ければ作る。
 *
 * 改名を先に行う。新名の空テーブルを先に作ると、旧名側のデータと分裂する。
 *
 * 副作用: caravan-book.db のスキーマ変更（ALTER TABLE RENAME / CREATE TABLE / CREATE INDEX）。
 */
export function ensureJudgmentLogTargetTables(db: CaravanDbConnection, logger: CaravanLogger): void {
  renameLegacyTables(db, logger);
  const tables = new Set(existingTables(db));
  for (const target of TARGET_TABLES) {
    if (tables.has(target.name)) continue;
    if (target.parent !== undefined && !tables.has(target.parent)) continue;
    for (const sql of target.ddl) db.execMany(sql);
    tables.add(target.name);
    logger.info(`[judgment-log] created ${target.name}`);
  }
}

/**
 * 旧名（instructions・instruction_sessions・doctrine_judgments）のテーブルを `caravan_` へ改名する。
 *
 * 他のテーブルの REFERENCES 句も追従させるため、改名の間だけ foreign_keys を ON にする。
 * PRAGMA はトランザクションの中では効かないので、BEGIN の前に置く。失敗は巻き戻して throw する。
 */
function renameLegacyTables(db: CaravanDbConnection, logger: CaravanLogger): void {
  const statements = planTableRenames(existingTables(db), CARAVAN_INSTRUCTION_RENAMES);
  if (statements.length === 0) return;
  const foreignKeysOn = Number(db.exec('PRAGMA foreign_keys')[0]?.values[0]?.[0] ?? 0) === 1;
  db.execMany('PRAGMA foreign_keys = ON');
  try {
    db.execMany('BEGIN IMMEDIATE');
    try {
      for (const sql of statements) db.execMany(sql);
      db.execMany('COMMIT');
    } catch (err) {
      db.execMany('ROLLBACK');
      throw err;
    }
  } finally {
    if (!foreignKeysOn) db.execMany('PRAGMA foreign_keys = OFF');
  }
  logger.info(`[judgment-log] renamed legacy tables: ${statements.join('; ')}`);
}
