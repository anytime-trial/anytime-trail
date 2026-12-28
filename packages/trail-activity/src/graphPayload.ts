/**
 * リモート（Supabase）の `graph_json` 列に置くグラフの保存形式。
 *
 * グラフの JSON は 1 件十数 MB あり、そのまま送ると中継サーバーに接続を切られるため、
 * gzip で圧縮し、TEXT 列に入るよう base64 にして `gzip:` を付ける。
 * 接頭辞の無い値は、圧縮前の版が送った JSON として扱う（JSON は `gzip:` で始まらない）。
 *
 * 送信側（Node）と読み出し側（ブラウザ・Node）の両方で使うため、Web 標準の API だけで書く。
 */
const GZIP_PREFIX = 'gzip:';

/** `String.fromCharCode` の引数の数の上限を超えないための分割幅。 */
const BINARY_CHUNK_SIZE = 0x8000;

export async function encodeGraphPayload(json: string): Promise<string> {
  const compressed = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += BINARY_CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BINARY_CHUNK_SIZE));
  }
  return GZIP_PREFIX + btoa(binary);
}

/** 保存値を JSON 文字列へ戻す。壊れた値は reject する。 */
export async function decodeGraphPayload(stored: string): Promise<string> {
  if (!stored.startsWith(GZIP_PREFIX)) return stored;
  const binary = atob(stored.slice(GZIP_PREFIX.length));
  // Uint8Array.from は 1 文字ずつ反復し、数 MB で 100 MB 級の一時メモリを使うため、添字で写す。
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
