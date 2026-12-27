/** 文字列をコードユニット順に比べる。`localeCompare` と違い、実行環境のロケールで順序が変わらない。 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
