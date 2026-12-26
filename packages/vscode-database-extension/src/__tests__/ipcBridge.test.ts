import type * as vscode from 'vscode';
import type { BetterSqlite3Adapter } from '@anytime-markdown/database-core/BetterSqlite3Adapter';
import type { QueryResult } from '@anytime-markdown/database-core';
import { setupIpcBridge } from '../ipcBridge';

type Handler = (msg: unknown) => Promise<void>;

function setup(result: QueryResult): {
  send: Handler;
  posted: unknown[];
  onMutation: jest.Mock;
} {
  let handler: Handler | undefined;
  const posted: unknown[] = [];
  const panel = {
    webview: {
      onDidReceiveMessage: (h: Handler) => {
        handler = h;
        return { dispose: () => undefined };
      },
      postMessage: (m: unknown) => {
        posted.push(m);
        return Promise.resolve(true);
      },
    },
  } as unknown as vscode.WebviewPanel;
  const adapter = {
    executeSql: jest.fn().mockResolvedValue(result),
  } as unknown as BetterSqlite3Adapter;
  const onMutation = jest.fn();
  setupIpcBridge(panel, adapter, onMutation);
  if (!handler) throw new Error('handler was not registered');
  return { send: handler, posted, onMutation };
}

const rpc = (sql: string) => ({ type: 'rpc', id: '1', method: 'executeSql', params: { sql } });
const result = (isMutation: boolean): QueryResult => ({
  columns: [],
  rows: [],
  executionTimeMs: 0,
  isMutation,
});

describe('setupIpcBridge: 未保存の検知', () => {
  it.each([
    'INSERT INTO t(a) VALUES (1) RETURNING *',
    'PRAGMA user_version = 3',
    'WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x',
  ])('アダプタが書き込みと報告した %p を未保存として通知する', async (sql) => {
    const { send, onMutation, posted } = setup(result(true));
    await send(rpc(sql));
    expect(onMutation).toHaveBeenCalledTimes(1);
    expect(posted).toHaveLength(1);
  });

  it('アダプタが読み取りと報告した文は通知しない', async () => {
    const { send, onMutation } = setup(result(false));
    await send(rpc('SELECT 1'));
    expect(onMutation).not.toHaveBeenCalled();
  });
});
