/** リモートの trail_repos にスキーマが seed する「未解決 repo」の行（repo_name=''）の ID。 */
export const UNRESOLVED_REPO_ID = 0;

interface RepoRow {
  repo_id: number;
  repo_name: string;
  created_at: string | null;
}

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
