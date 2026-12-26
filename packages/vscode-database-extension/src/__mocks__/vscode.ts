// VS Code API minimal mock for unit testing (jest moduleNameMapper 経由で解決される)

interface MockUri {
  readonly scheme: string;
  readonly fsPath: string;
  readonly path: string;
  toString(): string;
}

export const Uri = {
  file: (fsPath: string): MockUri => ({ scheme: 'file', fsPath, path: fsPath, toString: () => fsPath }),
  joinPath: (base: { fsPath: string }, ...segments: string[]): MockUri =>
    Uri.file([base.fsPath, ...segments].join('/')),
};

export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}

export class TreeItem {
  label: string;
  collapsibleState?: TreeItemCollapsibleState;
  description?: string;
  tooltip?: string;
  contextValue?: string;
  iconPath?: unknown;
  resourceUri?: unknown;
  command?: unknown;

  constructor(label: string, collapsibleState?: TreeItemCollapsibleState) {
    this.label = label;
    this.collapsibleState = collapsibleState;
  }
}

export class ThemeIcon {
  constructor(public readonly id: string) {}
}

export class EventEmitter<T> {
  private readonly listeners = new Set<(e: T) => void>();
  readonly event = (listener: (e: T) => void): { dispose: () => void } => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };
  fire(data: T): void {
    this.listeners.forEach((l) => l(data));
  }
  dispose(): void {
    this.listeners.clear();
  }
}

/** 本物の l10n.t と同じく {0} 形式のプレースホルダを置換する。 */
export const l10n = {
  t: (message: string, ...args: unknown[]): string =>
    message.replaceAll(/\{(\d+)\}/g, (match, index: string) => {
      const value = args[Number(index)];
      return value === undefined ? match : String(value);
    }),
};

export const workspace = {
  workspaceFolders: undefined as { uri: { fsPath: string } }[] | undefined,
  /** 設定は未設定として扱い、呼び出し側の既定値を返す。 */
  getConfiguration: (_section?: string) => ({
    get: <T>(_key: string, defaultValue?: T): T | undefined => defaultValue,
  }),
  onDidChangeConfiguration: (_listener: (e: unknown) => void): { dispose: () => void } => ({
    dispose: () => undefined,
  }),
};
