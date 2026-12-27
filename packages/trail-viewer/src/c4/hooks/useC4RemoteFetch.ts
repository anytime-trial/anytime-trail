import { useEffect } from 'react';

import type {
  BoundaryInfo,
  C4Model,
  C4ReleaseEntry,
  ComplexityMatrix,
  CoverageDiffMatrix,
  CoverageMatrix,
  DocLink,
  DsmMatrix,
  FeatureMatrix,
} from '@anytime-markdown/trail-activity/c4';

import {
  fetchC4InitialPayloads,
  isComplexityPayload,
  isDsmMatrixPayload,
  isModelPayload,
  parseCoveragePayload,
  parseDocsPayload,
  parseReleasesPayload,
} from './c4WsMessages';

/**
 * 起動時に Remote-mode (DB 永続済みモデル) からの初期 fetch を行う hook。
 *
 * - serverUrl === undefined → local mode (fetch しない)
 * - serverUrl === '' → same-origin 相対パス（Next.js 同居モード）
 * - それ以外 → 絶対 URL（拡張機能モード）
 */
export function useRemoteInitialFetch(
  serverUrl: string | undefined,
  selectedRelease: string,
  selectedRepo: string,
  setC4Model: (m: C4Model | null) => void,
  setBoundaries: (b: readonly BoundaryInfo[]) => void,
  setDsmMatrix: (m: DsmMatrix | null) => void,
  setFeatureMatrix: (m: FeatureMatrix | null) => void,
  setCoverageMatrix: (m: CoverageMatrix | null) => void,
  setCoverageDiff: (m: CoverageDiffMatrix | null) => void,
  setComplexityMatrix: (m: ComplexityMatrix | null) => void,
  setReleases: (entries: readonly C4ReleaseEntry[]) => void,
  setDocLinks: (docs: readonly DocLink[]) => void,
  enabled = true,
): void {
  useEffect(() => {
    // C4 タブ未訪問の間は 6 本の初期 fetch を発行しない（起動時過剰取得の回避）。
    if (!enabled) return;
    if (serverUrl === undefined) return;

    let cancelled = false;
    // release/repo 切替やアンマウント時に in-flight な 6 本の fetch を中断する。
    const controller = new AbortController();
    const signal = controller.signal;

    async function fetchInitial(): Promise<void> {
      const { modelJson, dsmJson, covJson, complexityJson, docsJson, releasesRes } =
        await fetchC4InitialPayloads(serverUrl ?? '', selectedRelease, selectedRepo, signal);
      if (cancelled) return;

      if (isModelPayload(modelJson)) {
        setC4Model(modelJson.model);
        setBoundaries(modelJson.boundaries);
        setFeatureMatrix(modelJson.featureMatrix ?? null);
      } else {
        setC4Model(null);
        setBoundaries([]);
        setFeatureMatrix(null);
      }

      if (isDsmMatrixPayload(dsmJson)) {
        setDsmMatrix(dsmJson.matrix);
      } else {
        setDsmMatrix(null);
      }

      const coverage = parseCoveragePayload(covJson);
      setCoverageMatrix(coverage.coverageMatrix);
      setCoverageDiff(coverage.coverageDiff);

      setComplexityMatrix(isComplexityPayload(complexityJson) ? complexityJson.complexityMatrix : null);

      const docs = parseDocsPayload(docsJson);
      if (docs) setDocLinks(docs);

      if (releasesRes?.status === 200) {
        const entries = parseReleasesPayload(await releasesRes.json());
        if (!cancelled && entries) setReleases(entries);
      }
    }

    void fetchInitial();
    return () => { cancelled = true; controller.abort(); };
  }, [enabled, serverUrl, selectedRelease, selectedRepo, setC4Model, setBoundaries, setDsmMatrix, setFeatureMatrix, setCoverageMatrix, setCoverageDiff, setComplexityMatrix, setReleases, setDocLinks]);
}
