import path from 'node:path';

import { analyzeWithProgram } from '@anytime-markdown/trail-activity/analyze';
import { loadAnalyzeExclude } from '@anytime-markdown/trail-activity/analyzeExclude';
import {
  discoverPythonFiles,
  PythonLanguageAnalyzer,
} from '@anytime-markdown/code-analysis-python';
import { mergeTrailGraphs } from '@anytime-markdown/code-analysis-core';
import { rebaseTrailGraph } from '@anytime-markdown/code-analysis-core/model';
import type { TrailGraph } from '@anytime-markdown/trail-activity';
import type { AnalyzeChildRequest, AnalyzeComputeResult, DecisionComment } from './analyzeChildProtocol';

/** best-effort な失敗を warnings へ載せるためのメッセージ整形。 */
function formatFailure(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * decision comment（WHY/RATIONALE/理由）抽出。trail-caravan-book は typescript を持たないため、
 * ts.Program を持つ本プロセス（analyze-child）で走査し結果を返す（trail-db 経由で memory が読む）。
 * 失敗は warnings へ退避し undefined を返す（best-effort）。
 */
async function scanDecisionCommentsSafely(
  program: ReturnType<typeof analyzeWithProgram>['program'],
  analysisRoot: string,
  warnings: string[],
): Promise<DecisionComment[] | undefined> {
  try {
    const { scanDecisionComments } = await import('./scanDecisionComments.js');
    return scanDecisionComments(program, analysisRoot);
  } catch (err) {
    warnings.push(`decision comment scan failed: ${formatFailure(err)}`);
    return undefined;
  }
}

/**
 * 本番グラフとテストグラフを同じ ID 対応で rebase する。
 * テストグラフの辺は本番ノードを指すため、テストグラフだけを rebase すると
 * 本番ノードの ID が変換されず、テスト→本番の辺が切れる。連結して 1 回 rebase し、
 * rebaseTrailGraph が nodes / edges の順序を保つことを使って元の 2 つに切り分ける。
 */
export function rebaseWithTestGraph(
  graph: TrailGraph,
  testGraph: TrailGraph | undefined,
  prefix: string,
  projectRoot: string,
): { graph: TrailGraph; testGraph: TrailGraph | undefined } {
  if (!testGraph) return { graph: rebaseTrailGraph(graph, prefix, projectRoot), testGraph: undefined };
  const merged = rebaseTrailGraph(
    { ...graph, nodes: [...graph.nodes, ...testGraph.nodes], edges: [...graph.edges, ...testGraph.edges] },
    prefix,
    projectRoot,
  );
  return {
    graph: {
      nodes: merged.nodes.slice(0, graph.nodes.length),
      edges: merged.edges.slice(0, graph.edges.length),
      metadata: { ...graph.metadata, projectRoot },
    },
    testGraph: {
      nodes: merged.nodes.slice(graph.nodes.length),
      edges: merged.edges.slice(graph.edges.length),
      metadata: { ...testGraph.metadata, projectRoot },
    },
  };
}

/**
 * TS 経路の純粋計算。analyzeWithProgram と Python グラフのマージを行い、
 * シリアライズ可能な AnalyzeComputeResult を返す。DB 書き込み・vscode 依存を含まないため
 * 子プロセス (analyzeChildEntry) からそのまま呼べる。
 */
export async function computeAnalysis(
  req: AnalyzeChildRequest,
  onProgress?: (phase: string, percent: number) => void,
): Promise<AnalyzeComputeResult> {
  const { analysisRoot, tsconfigPath, pythonWasmPath } = req;
  const warnings: string[] = [];
  const exclude = loadAnalyzeExclude(req.excludeRoot ?? analysisRoot);

  const { graph, testGraph, program } = analyzeWithProgram({
    tsconfigPath,
    exclude,
    collectTestGraph: req.collectTestGraph === true,
    onProgress: (phase) => onProgress?.(phase, 0),
  });

  let decisionComments: DecisionComment[] | undefined;
  if (req.includeDecisionComments) {
    decisionComments = await scanDecisionCommentsSafely(program, analysisRoot, warnings);
  }

  const relativeTsRoot = path.relative(analysisRoot, path.dirname(tsconfigPath));
  const tsPrefix = relativeTsRoot.split(path.sep).join('/');
  let resultGraph = graph;
  let resultTestGraph = testGraph;
  if (tsPrefix === '..' || tsPrefix.startsWith('../')) {
    warnings.push(`tsconfig root is outside analysis root; graph rebase skipped: ${tsPrefix}`);
  } else {
    ({ graph: resultGraph, testGraph: resultTestGraph } = rebaseWithTestGraph(
      graph,
      testGraph,
      tsPrefix,
      analysisRoot,
    ));
  }

  const pythonFiles = discoverPythonFiles(analysisRoot, exclude);
  if (pythonFiles.length > 0) {
    try {
      const analyzer = new PythonLanguageAnalyzer(pythonWasmPath);
      await analyzer.init();
      const pyGraph = analyzer.analyze({ projectRoot: analysisRoot, exclude });
      resultGraph = mergeTrailGraphs([resultGraph, pyGraph], analysisRoot);
    } catch (err) {
      warnings.push(`python graph failed: ${formatFailure(err)}`);
    }
  }

  return {
    graph: resultGraph,
    testGraph: resultTestGraph,
    decisionComments,
    warnings,
  };
}
