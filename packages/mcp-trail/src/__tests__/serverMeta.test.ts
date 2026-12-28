/**
 * K2（mcp-trail 要件 FR-04・FR-23 / AC-07）: server 層を通った R2・R3 の応答に meta が付き、
 * R1・R4・R5 の応答は変わらないことを、MCP クライアントから呼んで確かめる。
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { openBetterSqlite3 } from '../internal/loadBetterSqlite3';
import * as router from '../router';
import * as planContextTool from '../tools/getPlanContext';
import * as bugHistoryTool from '../tools/getBugHistory';
import * as reviewFindingsTool from '../tools/listReviewFindings';
import { createMcpServer } from '../server';

const GRAPH_AT = '2026-09-30T02:39:50.811Z';

let ws: string;
let client: Client;
const savedWsEnv = process.env.TRAIL_WORKSPACE_PATH;
const savedRepoEnv = process.env.TRAIL_REPO_NAME;

function seedDbs(): void {
  const dir = path.join(ws, '.anytime', 'trail', 'db');
  fs.mkdirSync(dir, { recursive: true });
  const activity = openBetterSqlite3(path.join(dir, 'activity.db'), { readonly: false });
  activity.exec(`
    CREATE TABLE activity_repos (repo_id INTEGER PRIMARY KEY, repo_name TEXT NOT NULL);
    CREATE TABLE activity_current_code_graphs (repo_id INTEGER PRIMARY KEY, graph_json TEXT NOT NULL, generated_at TEXT, updated_at TEXT);
    INSERT INTO activity_repos VALUES (1, 'repo-a');
    INSERT INTO activity_current_code_graphs VALUES (1, '{}', '${GRAPH_AT}', '${GRAPH_AT}');
  `);
  activity.close();
  const caravan = openBetterSqlite3(path.join(dir, 'caravan-book.db'), { readonly: false });
  caravan.exec('CREATE TABLE caravan_bug_fixes (id TEXT PRIMARY KEY)');
  caravan.close();
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const res = await client.callTool({ name, arguments: args });
  const content = res.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0].text) as Record<string, unknown>;
}

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-server-meta-'));
  seedDbs();
  process.env.TRAIL_WORKSPACE_PATH = ws;
  process.env.TRAIL_REPO_NAME = 'repo-a';
  const server = createMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  jest.restoreAllMocks();
  fs.rmSync(ws, { recursive: true, force: true });
  if (savedWsEnv === undefined) delete process.env.TRAIL_WORKSPACE_PATH;
  else process.env.TRAIL_WORKSPACE_PATH = savedWsEnv;
  if (savedRepoEnv === undefined) delete process.env.TRAIL_REPO_NAME;
  else process.env.TRAIL_REPO_NAME = savedRepoEnv;
});

describe('R3: 解析の時点を meta に載せる', () => {
  it('オブジェクト応答は既存のキーを残して meta を足す', async () => {
    jest.spyOn(router, 'route').mockResolvedValue({ model: { elements: [] } });
    const body = await call('get_c4_model');
    expect(body).toEqual({ model: { elements: [] }, meta: { asOf: GRAPH_AT, asOfSource: 'code_graph' } });
  });

  it('配列応答は { items, meta } になる', async () => {
    jest.spyOn(router, 'route').mockResolvedValue({ model: { elements: [{ id: 'e1', type: 'system', name: 'E' }] } });
    const body = await call('list_elements');
    expect(body).toEqual({
      items: [{ id: 'e1', type: 'system', name: 'E' }],
      meta: { asOf: GRAPH_AT, asOfSource: 'code_graph' },
    });
  });
});

describe('R2: 時点を載せず、incomplete だけを meta へ寄せる', () => {
  it('履歴ツールの統合後は 16 本を登録し、追加フィールドをハンドラーへ渡す', async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(16);
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['get_bug_history', 'list_review_findings']));
    const bugHistory = jest.spyOn(bugHistoryTool, 'handleGetBugHistory').mockResolvedValue({ items: [] });
    const reviewFindings = jest.spyOn(reviewFindingsTool, 'handleListReviewFindings').mockResolvedValue({
      items: [], incomplete: [{ kind: 'missing_files_excluded', unit: 'review_findings', count: 2 }],
    });
    const bugInput = { workspacePath: ws, detail: 'full', query: 'crash', commit_sha: 'abc' };
    const reviewInput = { workspacePath: ws, status: 'all', package: 'mcp-trail' };
    await call('get_bug_history', bugInput);
    expect(bugHistory).toHaveBeenCalledWith(bugInput);
    expect(await call('list_review_findings', reviewInput)).toEqual({
      items: [], meta: { incomplete: [{ kind: 'missing_files_excluded', unit: 'review_findings', count: 2 }] },
    });
    expect(reviewFindings).toHaveBeenCalledWith(reviewInput);
  });

  it('配列応答の get_bug_history は { items, meta } になり、meta に時点を載せない', async () => {
    jest.spyOn(bugHistoryTool, 'handleGetBugHistory').mockResolvedValue({ items: [] });
    const body = await call('get_bug_history', { workspacePath: ws });
    expect(body).toEqual({ items: [], meta: {} });
  });

  it('上限で打ち切った R2 の応答は、meta.incomplete に truncated_by_limit が載る（AC-11）', async () => {
    const truncated = { kind: 'truncated_by_limit', unit: 'bug_fixes', returned: 1, total: 4 } as const;
    jest.spyOn(bugHistoryTool, 'handleGetBugHistory').mockResolvedValue({ items: [], incomplete: [truncated] });
    const body = await call('get_bug_history', { workspacePath: ws, limit: 1 });
    expect(body).toEqual({
      items: [],
      meta: { incomplete: [truncated] },
    });
  });

  it('get_plan_context の incomplete はトップレベルから meta.incomplete へ移る', async () => {
    const other = { kind: 'section_failed', sections: ['cochange'], detail: 'boom' };
    jest.spyOn(planContextTool, 'handleGetPlanContext').mockResolvedValue({
      unaddressed_findings: [],
      recurring_bugs: [],
      cochange_partners: [],
      truncated: {},
      incomplete: [other],
    } as unknown as Awaited<ReturnType<typeof planContextTool.handleGetPlanContext>>);
    const body = await call('get_plan_context', { target_paths: ['x'], workspacePath: ws });
    expect(body).not.toHaveProperty('incomplete');
    expect(body['meta']).toEqual({ incomplete: [other] });
  });
});

describe('R5: 対象外のツールは応答を変えない', () => {
  it('get_analyze_status の応答に meta を足さない', async () => {
    jest.spyOn(router, 'route').mockResolvedValue({ running: false });
    const body = await call('get_analyze_status');
    expect(body).toEqual({ running: false });
  });
});
