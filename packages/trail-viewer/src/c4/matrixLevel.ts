/** 行列表示（DSM・カバレッジ）の粒度。 */
export type MatrixLevel = 'package' | 'component' | 'code';

/** 行見出しの幅（px）。下の階層ほど名前が長い。 */
export const ROW_HEADER_WIDTH: Readonly<Record<MatrixLevel, number>> = { package: 120, component: 200, code: 280 };
