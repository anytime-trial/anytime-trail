/** 保存先が決まらず、Trail DB を開けないことを表す。 */
export class TrailDatabaseUnavailableError extends Error {
  constructor() {
    super('Trail DB storage directory is not resolved (no workspace folder is open).');
    this.name = 'TrailDatabaseUnavailableError';
  }
}

export interface LazyTrailDatabase<T> {
  /**
   * Trail DB を返す。初回の呼び出しで生成と初期化（ファイルの作成・マイグレーション）を行う。
   * 保存先が未解決なら TrailDatabaseUnavailableError で失敗する。
   */
  get(): Promise<T>;
}

export interface LazyTrailDatabaseOptions<T> {
  /** DB を置くフォルダ。ワークスペース未オープンなどで決まらなければ undefined。 */
  readonly storageDir: string | undefined;
  readonly create: (storageDir: string) => T;
}

/**
 * Trail DB の生成と初期化を、実際に使う操作（Supabase 同期）まで遅らせる。
 *
 * 生成するとファイルの作成・マイグレーション・旧名からのリネームが走る。拡張の起動時に
 * 行うと、単に .db を閲覧しただけの利用者の手元に activity.db ができ、同じ DB を持つ
 * Trail デーモンとも起動のたびに競合する。保存先が未解決のとき既定の場所（cwd 配下）へ
 * 落とさないのも同じ理由である。
 */
export function createLazyTrailDatabase<T extends { init(): Promise<void> }>(
  opts: LazyTrailDatabaseOptions<T>,
): LazyTrailDatabase<T> {
  let pending: Promise<T> | undefined;

  const open = async (storageDir: string): Promise<T> => {
    const db = opts.create(storageDir);
    await db.init();
    return db;
  };

  return {
    get: () => {
      const { storageDir } = opts;
      if (storageDir === undefined) {
        return Promise.reject(new TrailDatabaseUnavailableError());
      }
      pending ??= open(storageDir).catch((err: unknown) => {
        // 失敗を抱えたままにせず、次の呼び出しでやり直せるようにする。
        pending = undefined;
        throw err;
      });
      return pending;
    },
  };
}
