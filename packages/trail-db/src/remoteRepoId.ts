import type { IRemoteTrailStore } from './IRemoteTrailStore';

/** リモートの trail_repos にスキーマが seed する「未解決 repo」の行（repo_name=''）の ID。 */
export const UNRESOLVED_REPO_ID = 0;

type RepoRow = Parameters<IRemoteTrailStore['upsertRepos']>[0][number];

export interface RemoteRepoIds {
  /** リモートへ送る repo。未解決 repo は seed 済みの行を使うため含めない。 */
  readonly repos: readonly RepoRow[];
  toRemoteId(repoId: number): number;
  /** 行の repo_id をリモートの ID に読み替える。null / undefined はそのまま残す。 */
  toRemoteRows<T extends { repo_id?: number | null }>(rows: readonly T[]): T[];
}

/**
 * ローカルの repo_id をリモートの repo_id へ対応づける。
 *
 * 未解決 repo（repo_name=''）は、ローカルでは通常の採番で ID が付くが、リモートでは 0 に固定されている。
 * そのまま送ると UNIQUE (repo_name) に違反して同期全体が止まるため、0 へ読み替える。
 *
 * 前提: 旧移行で残った repo_id=0 の行と空名 repo の行が、同じキー（コミットハッシュ・tag 等）で
 * 併存しないこと。重複は除かないので、併存するとその upsert が失敗し、エラーとして記録される。
 */
export function createRemoteRepoIds(localRepos: readonly RepoRow[]): RemoteRepoIds {
  const unresolvedIds = new Set(localRepos.filter((r) => r.repo_name === '').map((r) => r.repo_id));
  const toRemoteId = (repoId: number): number => (unresolvedIds.has(repoId) ? UNRESOLVED_REPO_ID : repoId);
  return {
    repos: localRepos.filter((r) => !unresolvedIds.has(r.repo_id)),
    toRemoteId,
    toRemoteRows: (rows) =>
      rows.map((r) => (r.repo_id == null ? r : { ...r, repo_id: toRemoteId(r.repo_id) })),
  };
}
