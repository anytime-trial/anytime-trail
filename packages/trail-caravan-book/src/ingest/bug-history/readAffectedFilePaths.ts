import type { CaravanDbConnection } from '../../db/connection/types';
import type { CaravanLogger } from '../../logger';

export interface ReadAffectedFilePathsInput {
  db: CaravanDbConnection;
  commitSha: string;
  repoName: string;
  logger: CaravanLogger;
}

/**
 * 修正コミットが触れたファイルを、attach 済みの activity.db から読む。
 * 読めなければ空で返す（取り込みは続け、`affected_file_paths_json` が空の行になる）。
 */
export function readAffectedFilePaths(input: ReadAffectedFilePathsInput): string[] {
  const { db, commitSha, repoName, logger } = input;
  try {
    // trail.activity_commit_files は repo_name を持たない。repos を JOIN して repo_name → repo_id を解決する
    const result = db.exec(
      `SELECT cf.file_path FROM trail.activity_commit_files cf
         JOIN trail.activity_repos r ON r.repo_id = cf.repo_id
        WHERE cf.commit_hash = ? AND r.repo_name = ?`,
      [commitSha, repoName]
    );
    return (result[0]?.values ?? []).map((r) => String(r[0]));
  } catch (err) {
    logger.error(
      `[anytime-memory] readAffectedFilePaths: failed to query activity_commit_files for commit=${commitSha}`,
      err
    );
    return [];
  }
}
