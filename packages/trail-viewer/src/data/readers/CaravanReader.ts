import type {
  CaravanBugCausalInfo,
  CaravanBugHistoryRow,
  CaravanFlightReviewFindingCountRow,
  CaravanFlightReviewFindingRow,
  CaravanFlightReviewFindingSummary,
  CaravanReviewHistoryRow,
  CaravanUnaddressedReviewFindingRow,
} from '../types';

export class CaravanReader {
  constructor(private readonly serverUrl: string) {}

  async getBugHistory(params: {
    pkg?: string;
    filePath?: string;
    category?: string;
    /**
     * 指示に属するセッションで絞る。空配列は「該当 0 件」としてサーバへ伝える
     * （パラメータを落とすと絞り込み無しになり、全バグが 1 指示の成果に見える）。
     */
    sessionIds?: readonly string[];
    /** ワークスペース（repo_name）で絞る。空文字・未指定は絞り込みなし。 */
    workspace?: string;
    limit?: number;
  } = {}): Promise<readonly CaravanBugHistoryRow[]> {
    const q = new URLSearchParams();
    if (params.pkg) q.set('pkg', params.pkg);
    if (params.filePath) q.set('filePath', params.filePath);
    if (params.category) q.set('category', params.category);
    if (params.sessionIds !== undefined) q.set('sessionIds', params.sessionIds.join(','));
    if (params.workspace) q.set('workspace', params.workspace);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    return this.fetchJson<CaravanBugHistoryRow[]>(`/api/caravan/bugs/history?${q}`);
  }

  /**
   * `getBugHistory` の失敗を投げる版。
   *
   * `fetchJson` は取得失敗を空配列で返すため、呼び出し側からは「0 件」と「取れなかった」が
   * 区別できない。Flight Record の詳細ペインは障害を実績 0 件として見せてはならないので、
   * こちらを使って失敗を表に出す。既存パネルの空表示の挙動は変えない。
   */
  async getBugHistoryStrict(params: {
    pkg?: string;
    category?: string;
    sessionIds?: readonly string[];
    /** ワークスペース（repo_name）で絞る。空文字・未指定は絞り込みなし。 */
    workspace?: string;
    limit?: number;
  } = {}): Promise<readonly CaravanBugHistoryRow[]> {
    const q = new URLSearchParams();
    if (params.pkg) q.set('pkg', params.pkg);
    if (params.category) q.set('category', params.category);
    if (params.sessionIds !== undefined) q.set('sessionIds', params.sessionIds.join(','));
    if (params.workspace) q.set('workspace', params.workspace);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    const res = await fetch(`${this.serverUrl}/api/caravan/bugs/history?${q}`);
    if (!res.ok) throw new Error(`GET /api/caravan/bugs/history failed: ${res.status}`);
    return await res.json() as CaravanBugHistoryRow[];
  }

  async getBugCausalInfo(bugEntityId: string): Promise<CaravanBugCausalInfo | null> {
    const q = new URLSearchParams({ bugEntityId });
    try {
      return await this.fetchJson<CaravanBugCausalInfo | null>(`/api/caravan/bugs/causal?${q}`);
    } catch {
      return null;
    }
  }

  async listUnaddressedReviewFindings(params: {
    category?: string;
    severity?: string;
    daysSinceMin?: number;
    limit?: number;
  } = {}): Promise<readonly CaravanUnaddressedReviewFindingRow[]> {
    const q = new URLSearchParams();
    if (params.category) q.set('category', params.category);
    if (params.severity) q.set('severity', params.severity);
    if (params.daysSinceMin !== undefined) q.set('daysSinceMin', String(params.daysSinceMin));
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    return this.fetchJson<CaravanUnaddressedReviewFindingRow[]>(`/api/caravan/reviews/unaddressed?${q}`);
  }

  async getReviewHistory(params: {
    targetFilePath?: string;
    pkg?: string;
    limit?: number;
  } = {}): Promise<readonly CaravanReviewHistoryRow[]> {
    const q = new URLSearchParams();
    if (params.targetFilePath) q.set('targetFilePath', params.targetFilePath);
    if (params.pkg) q.set('pkg', params.pkg);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    return this.fetchJson<CaravanReviewHistoryRow[]>(`/api/caravan/reviews/history?${q}`);
  }

  /** 指示単位の指摘件数。一覧の列に出すため、件数は専用の集計ルートから取る。 */
  async getFlightReviewFindingCounts(): Promise<readonly CaravanFlightReviewFindingCountRow[]> {
    return this.fetchJson<CaravanFlightReviewFindingCountRow[]>('/api/caravan/reviews/flight-counts');
  }

  /**
   * 対処率の分母別集計。サーバー側で集計に失敗した場合は null が返る（0 件と区別）。
   * workspace は一覧（getFlightReviewFindings）と同じ値を渡す — 集計だけ横断にすると
   * 画面の選択と分母が食い違う。
   */
  async getFlightReviewFindingSummary(
    params: { workspace?: string } = {},
  ): Promise<CaravanFlightReviewFindingSummary | null> {
    const q = new URLSearchParams();
    if (params.workspace) q.set('workspace', params.workspace);
    return this.fetchJson<CaravanFlightReviewFindingSummary | null>(
      `/api/caravan/reviews/flight-summary?${q}`,
    );
  }

  async getFlightReviewFindings(params: {
    instructionIds?: readonly string[];
    limit?: number;
  } = {}): Promise<readonly CaravanFlightReviewFindingRow[]> {
    const q = new URLSearchParams();
    if (params.instructionIds && params.instructionIds.length > 0) {
      q.set('instructionIds', params.instructionIds.join(','));
    }
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    return this.fetchJson<CaravanFlightReviewFindingRow[]>(`/api/caravan/reviews/flight-findings?${q}`);
  }

  private async fetchJson<T>(path: string): Promise<T> {
    try {
      const res = await fetch(`${this.serverUrl}${path}`);
      if (!res.ok) return [] as unknown as T;
      return await res.json() as T;
    } catch {
      return [] as unknown as T;
    }
  }
}
