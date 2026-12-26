import * as vscode from 'vscode';
import type { BetterSqlite3Adapter } from '@anytime-markdown/database-core/BetterSqlite3Adapter';
import { AnytimeDatabaseEditorProvider } from '../AnytimeDatabaseEditorProvider';
import { DatabaseDocument } from '../DatabaseDocument';
import type { AnytimeDatabaseLogger } from '../../logger';

type Handler = (msg: unknown) => unknown;

function makePanel(): {
  panel: vscode.WebviewPanel;
  emit: (msg: unknown) => Promise<void>;
  posted: Array<{ type?: string }>;
} {
  const handlers: Handler[] = [];
  const posted: Array<{ type?: string }> = [];
  const panel = {
    webview: {
      options: {},
      html: '',
      cspSource: 'vscode-webview://test',
      asWebviewUri: (u: unknown) => u,
      onDidReceiveMessage: (h: Handler) => {
        handlers.push(h);
        return { dispose: () => undefined };
      },
      postMessage: (m: { type?: string }) => {
        posted.push(m);
        return Promise.resolve(true);
      },
    },
    onDidDispose: () => ({ dispose: () => undefined }),
  } as unknown as vscode.WebviewPanel;
  return {
    panel,
    posted,
    emit: async (msg) => {
      await Promise.all(handlers.map((h) => h(msg)));
      // init の組み立て（listSchema）を待つ
      await new Promise((r) => setImmediate(r));
    },
  };
}

function makeProvider(adapter: Partial<BetterSqlite3Adapter>): {
  provider: AnytimeDatabaseEditorProvider;
  document: DatabaseDocument;
  logger: { info: jest.Mock; warn: jest.Mock; error: jest.Mock };
} {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const context = {
    extensionUri: vscode.Uri.file('/ext'),
  } as unknown as vscode.ExtensionContext;
  const provider = new AnytimeDatabaseEditorProvider(
    context,
    logger as unknown as AnytimeDatabaseLogger,
  );
  const document = new DatabaseDocument(
    vscode.Uri.file('/tmp/sample.db') as unknown as vscode.Uri,
    adapter as BetterSqlite3Adapter,
  );
  return { provider, document, logger };
}

const SCHEMA = { tables: [], views: [] };
const CAPS = { readOnly: false, canTransactionalSave: true, canExportBytes: false };

describe('AnytimeDatabaseEditorProvider', () => {
  it('変更の通知に undo を載せない（Ctrl+Z で未保存表示だけが消えない）', async () => {
    const adapter = {
      capabilities: CAPS,
      listSchema: jest.fn().mockResolvedValue(SCHEMA),
      executeSql: jest
        .fn()
        .mockResolvedValue({ columns: [], rows: [], executionTimeMs: 0, isMutation: true }),
    };
    const { provider, document } = makeProvider(adapter);
    const events: object[] = [];
    provider.onDidChangeCustomDocument((e) => events.push(e));
    const { panel, emit } = makePanel();
    await provider.resolveCustomEditor(document, panel);

    await emit({ type: 'rpc', id: '1', method: 'executeSql', params: { sql: 'UPDATE t SET x = 1' } });

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ document });
    expect(events[0]).not.toHaveProperty('undo');
    expect(events[0]).not.toHaveProperty('redo');
  });

  it('webview が ready を送り直すたびに、最新のスキーマで init を返す', async () => {
    const adapter = {
      capabilities: CAPS,
      listSchema: jest
        .fn()
        .mockResolvedValueOnce(SCHEMA)
        .mockResolvedValueOnce({ tables: [{ name: 't', columns: [] }], views: [] }),
    };
    const { provider, document } = makeProvider(adapter);
    const { panel, emit, posted } = makePanel();
    await provider.resolveCustomEditor(document, panel);

    await emit({ type: 'ready' });
    await emit({ type: 'ready' });

    const inits = posted.filter((m) => m.type === 'init') as Array<{ schema?: unknown }>;
    expect(inits).toHaveLength(2);
    expect(inits[1]?.schema).toEqual({ tables: [{ name: 't', columns: [] }], views: [] });
  });

  it('スキーマの取得に失敗しても例外で開けなくならず、失敗を webview へ知らせる', async () => {
    const adapter = {
      capabilities: CAPS,
      listSchema: jest.fn().mockRejectedValue(new Error('schema boom')),
    };
    const { provider, document, logger } = makeProvider(adapter);
    const { panel, emit, posted } = makePanel();
    await expect(provider.resolveCustomEditor(document, panel)).resolves.toBeUndefined();

    await emit({ type: 'ready' });

    expect(posted.filter((m) => m.type === 'init')).toHaveLength(0);
    expect(posted).toContainEqual({ type: 'initError', message: 'schema boom' });
    expect(logger.error).toHaveBeenCalled();
  });

  it('未保存の変更がある間は、バックアップを成功扱いにしない', async () => {
    const dirty = makeProvider({ hasUncommittedChanges: true });
    await expect(dirty.provider.backupCustomDocument(dirty.document)).rejects.toThrow(
      /cannot be backed up/,
    );
    const clean = makeProvider({ hasUncommittedChanges: false });
    await expect(clean.provider.backupCustomDocument(clean.document)).resolves.toMatchObject({
      id: 'noop',
    });
  });
});
