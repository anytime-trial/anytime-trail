import type { TrailDatabase } from '../../TrailDatabase';

export type ReleaseGraph = Parameters<TrailDatabase['saveReleaseGraph']>[0];

type RawDb = { run(sql: string, params?: unknown[]): void };

/** 公開 API で作れない行を直接入れるための、内部の DB ハンドル。 */
export const rawDb = (db: TrailDatabase): RawDb => (db as unknown as { ensureDb(): RawDb }).ensureDb();

/** ノードもエッジも無いグラフ。 */
export const emptyGraph = (analyzedAt: string): ReleaseGraph => ({
  metadata: { projectRoot: '/r', analyzedAt, version: '1', tsconfig: '', tsconfigPath: '' },
  nodes: [],
  edges: [],
}) as unknown as ReleaseGraph;
