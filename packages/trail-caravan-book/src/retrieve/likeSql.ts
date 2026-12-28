/** LIKE パターンへ埋め込む値の % / _ / \ を無効化する（ESCAPE '\' とペアで使う） */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
