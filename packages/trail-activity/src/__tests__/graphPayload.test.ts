import { gzipSync } from 'node:zlib';
import { decodeGraphPayload, encodeGraphPayload } from '../graphPayload';

describe('graphPayload', () => {
  it('圧縮して元の文字列へ戻せる（日本語・絵文字を含む）', async () => {
    const json = JSON.stringify({ nodes: [{ id: 'file::a.ts', label: '図 🚀' }], edges: [] });
    const encoded = await encodeGraphPayload(json);

    expect(encoded.startsWith('gzip:')).toBe(true);
    expect(await decodeGraphPayload(encoded)).toBe(json);
  });

  it('繰り返しの多い数 MB のグラフを 1/10 未満にし、元へ戻せる', async () => {
    const nodes = Array.from({ length: 30_000 }, (_, i) => ({
      id: `file::packages/foo/src/file${i}.ts`, label: `file${i}.ts`, type: 'file', filePath: `packages/foo/src/file${i}.ts`, line: 1,
    }));
    const json = JSON.stringify({ nodes, edges: [], metadata: {} });
    const encoded = await encodeGraphPayload(json);

    expect(encoded.length).toBeLessThan(json.length / 10);
    expect(await decodeGraphPayload(encoded)).toBe(json);
  });

  it('接頭辞の無い値は、圧縮前の版が送った JSON としてそのまま返す', async () => {
    expect(await decodeGraphPayload('{"nodes":[]}')).toBe('{"nodes":[]}');
  });

  it('保存形式は「gzip:」＋ gzip の base64 である', async () => {
    const stored = `gzip:${gzipSync('{"nodes":[]}').toString('base64')}`;
    expect(await decodeGraphPayload(stored)).toBe('{"nodes":[]}');
  });

  it('途中で切れた値は reject する', async () => {
    const encoded = await encodeGraphPayload(JSON.stringify({ nodes: Array.from({ length: 500 }, (_, i) => i) }));
    await expect(decodeGraphPayload(encoded.slice(0, 5 + 400))).rejects.toThrow();
    await expect(decodeGraphPayload('gzip:@@@')).rejects.toThrow();
  });
});
