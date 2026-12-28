/**
 * FR-04（mcp-trail 要件定義書）: R3 は解析の実行日時を応答の meta.asOf に載せる。R2 は時点を持たない。
 * 時点が読めないときは応答を止めず（補助情報のため fail-open）、asOf: null と理由を返す。
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openBetterSqlite3 } from '../../internal/loadBetterSqlite3';
import { readResponseMeta } from '../../meta/readResponseMeta';

let ws: string;

function dbDir(): string {
  return path.join(ws, '.anytime', 'trail', 'db');
}

function writeActivityDb(opts: { generatedAt?: string | null; generatedAtB?: string } = {}): void {
  const db = openBetterSqlite3(path.join(dbDir(), 'activity.db'), { readonly: false });
  db.exec(`
    CREATE TABLE activity_repos (repo_id INTEGER PRIMARY KEY, repo_name TEXT NOT NULL);
    CREATE TABLE activity_current_code_graphs (repo_id INTEGER PRIMARY KEY, graph_json TEXT NOT NULL, generated_at TEXT, updated_at TEXT);
    INSERT INTO activity_repos VALUES (1, 'repo-a'), (2, 'repo-b');
  `);
  if (opts.generatedAt !== undefined) {
    db.prepare('INSERT INTO activity_current_code_graphs VALUES (1, ?, ?, ?)').run('{}', opts.generatedAt, opts.generatedAt);
  }
  if (opts.generatedAtB !== undefined) {
    db.prepare('INSERT INTO activity_current_code_graphs VALUES (2, ?, ?, ?)').run('{}', opts.generatedAtB, opts.generatedAtB);
  }
  db.close();
}

const savedRepoEnv = process.env.TRAIL_REPO_NAME;

beforeEach(() => {
  delete process.env.TRAIL_REPO_NAME;
  // workspace の basename を repo 名にする（HTTP 経路のツール本体は basename で repo を決める）
  ws = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-meta-')), 'repo-a');
  fs.mkdirSync(dbDir(), { recursive: true });
});

afterEach(() => {
  fs.rmSync(path.dirname(ws), { recursive: true, force: true });
  if (savedRepoEnv === undefined) delete process.env.TRAIL_REPO_NAME;
  else process.env.TRAIL_REPO_NAME = savedRepoEnv;
});

describe('readResponseMeta: R3（解析の時点）', () => {
  it('コードグラフ系は対象 repo の generated_at を返す', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z' });
    const meta = await readResponseMeta('get_code_dependencies', { workspacePath: ws, repoName: 'repo-a' });
    expect(meta).toEqual({ asOf: '2026-09-30T02:39:50.811Z', asOfSource: 'code_graph' });
  });

  it('repoName 省略時、HTTP 経路のツールは本体と同じく workspace の basename で repo を決める（解析済み repo が複数でも）', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z', generatedAtB: '2026-08-02T08:20:45.925Z' });
    for (const tool of ['get_code_dependencies', 'query_code_graph', 'find_code_path'] as const) {
      expect(await readResponseMeta(tool, { workspacePath: ws })).toEqual({ asOf: '2026-09-30T02:39:50.811Z', asOfSource: 'code_graph' });
    }
  });

  it('repoName 省略時、直読み経路のツールは本体と同じく DB から repo を決め、複数なら asOf: null と理由を返す', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z', generatedAtB: '2026-08-02T08:20:45.925Z' });
    const meta = await readResponseMeta('get_c4_model', { workspacePath: ws });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable', detail: expect.stringContaining('Multiple repos') })]);
  });

  it('未解析の repo は asOf: null と理由を返す', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z' });
    const meta = await readResponseMeta('list_elements', { workspacePath: ws, repoName: 'repo-b' });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable', source: 'code_graph' })]);
  });

  it('activity.db が無ければ例外にせず asOf: null と理由を返す', async () => {
    const meta = await readResponseMeta('get_c4_model', { workspacePath: ws, repoName: 'repo-a' });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable', source: 'code_graph' })]);
  });
});
