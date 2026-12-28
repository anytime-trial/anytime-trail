import * as fs from 'node:fs';
import * as path from 'node:path';

/** ワークスペース直下からの相対パスの実在。外へ出るパスは在るとみなさない */
export function workspaceFileExists(workspacePath: string): (relativePath: string) => boolean {
  const root = path.resolve(workspacePath);
  return (relativePath) => {
    const full = path.resolve(root, relativePath);
    return full.startsWith(root + path.sep) && fs.existsSync(full);
  };
}
