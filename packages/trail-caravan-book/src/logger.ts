export interface CaravanLogger {
  info(message: string): void;
  error(message: string, error?: unknown): void;
  warn?(message: string): void;
}

/**
 * 警告を出す。`warn` は optional なので、未実装なら `info` へ落とす。
 * `logger.warn?.(...)` だと未実装環境で警告が黙って消える（silent catch と同じ害）。
 */
export function warnOrInfo(logger: CaravanLogger, message: string): void {
  if (logger.warn) logger.warn(message);
  else logger.info(message);
}

export const noopLogger: CaravanLogger = {
  info: () => {},
  error: () => {},
  warn: () => {},
};
