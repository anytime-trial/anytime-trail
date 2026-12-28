/**
 * kbSnapshotCommands — 復元と縮小の記録が、保存されるログ（TrailLogger）に 1 回だけ残ることを確かめる。
 */
import * as vscode from 'vscode';

import { TrailLogger } from '../../utils/TrailLogger';
import { notifyKbShrink, registerKbSnapshotCommands } from '../kbSnapshotCommands';

const mockedWindow = vscode.window as unknown as Record<
  'showWarningMessage' | 'showInformationMessage' | 'showErrorMessage' | 'showQuickPick',
  jest.Mock
>;
const mockedCommands = vscode.commands as unknown as { registerCommand: jest.Mock };

function makeState(): vscode.Memento {
  const values = new Map<string, unknown>();
  return {
    get: (key: string) => values.get(key),
    update: async (key: string, value: unknown) => void (value === undefined ? values.delete(key) : values.set(key, value)),
    keys: () => [...values.keys()],
  } as unknown as vscode.Memento;
}

/** 拡張の起動に当たる。復元コマンドの本体を返す。 */
function activate(workspaceState: vscode.Memento, restoreKnowledgeBaseSnapshot: jest.Mock): () => Promise<void> {
  let handler: (() => Promise<void>) | undefined;
  mockedCommands.registerCommand.mockImplementation((_id: string, h: () => Promise<void>) => {
    handler = h;
    return { dispose: () => undefined };
  });
  const db = {
    listKnowledgeBaseSnapshots: () => [{ generation: 1, mtime: new Date('2026-12-28T00:00:00.000Z'), compressedSize: 1024 }],
    restoreKnowledgeBaseSnapshot,
  };
  registerKbSnapshotCommands({ subscriptions: [], workspaceState } as unknown as vscode.ExtensionContext, {
    getTrailDb: () => db as never,
    stopDaemon: async () => undefined,
  });
  if (!handler) throw new Error('command was not registered');
  return handler;
}

describe('kbSnapshotCommands', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    warn = jest.spyOn(TrailLogger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(TrailLogger, 'info').mockImplementation(() => undefined);
    jest.spyOn(TrailLogger, 'error').mockImplementation(() => undefined);
    mockedWindow.showQuickPick.mockImplementation(async (items: unknown[]) => items[0]);
    mockedWindow.showWarningMessage.mockResolvedValue('Restore');
    mockedWindow.showInformationMessage.mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('復元の記録を、次の起動で 1 回だけ警告ログへ出す', async () => {
    const state = makeState();
    const restore = jest.fn().mockResolvedValue({ restoredFrom: 'activity.db.kb.1.gz', safetyCopy: null });
    await activate(state, restore)();
    expect(restore).toHaveBeenCalledWith(1);
    expect(warn).not.toHaveBeenCalled();

    activate(state, restore);
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/kb-restore.*#1 \(activity\.db\.kb\.1\.gz\).*restored at \d{4}-/));

    activate(state, restore);
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('復元に失敗したら、記録を残さない', async () => {
    const state = makeState();
    const restore = jest.fn().mockRejectedValue(new Error('broken snapshot'));
    await activate(state, restore)();
    expect(mockedWindow.showErrorMessage).toHaveBeenCalled();

    activate(state, restore);
    await Promise.resolve();
    expect(warn).not.toHaveBeenCalled();
  });

  it('縮小の通知を受けたら、警告ログに 1 回残す（daemon が検知した分もここを通る）', () => {
    notifyKbShrink({ table: 'activity_current_code_graphs', repoName: 'repo1', before: 100, after: 10, lossRate: 0.9 });
    expect(warn.mock.calls).toEqual([[expect.stringContaining('activity_current_code_graphs (repo1) 100 -> 10 (loss 90%)')]]);
  });
});
