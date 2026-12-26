import { createLazyTrailDatabase, TrailDatabaseUnavailableError } from '../lazyTrailDatabase';

describe('createLazyTrailDatabase', () => {
  it('get を呼ぶまで DB を生成も初期化もしない', () => {
    const create = jest.fn();
    createLazyTrailDatabase({ storageDir: '/ws/.anytime/trail/db', create });
    expect(create).not.toHaveBeenCalled();
  });

  it('保存先が未解決なら生成せずに失敗する（cwd 配下へ作らない）', async () => {
    const create = jest.fn();
    const lazy = createLazyTrailDatabase({ storageDir: undefined, create });
    await expect(lazy.get()).rejects.toBeInstanceOf(TrailDatabaseUnavailableError);
    expect(create).not.toHaveBeenCalled();
  });

  it('初回の get で保存先を渡して生成・初期化し、以後は同じものを返す', async () => {
    const db = { init: jest.fn().mockResolvedValue(undefined) };
    const create = jest.fn().mockReturnValue(db);
    const lazy = createLazyTrailDatabase({ storageDir: '/ws/db', create });
    const [a, b] = await Promise.all([lazy.get(), lazy.get()]);
    expect(a).toBe(db);
    expect(b).toBe(db);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('/ws/db');
    expect(db.init).toHaveBeenCalledTimes(1);
  });

  it('初期化に失敗したら、次の get でやり直す', async () => {
    const bad = { init: jest.fn().mockRejectedValue(new Error('boom')) };
    const good = { init: jest.fn().mockResolvedValue(undefined) };
    const create = jest.fn().mockReturnValueOnce(bad).mockReturnValueOnce(good);
    const lazy = createLazyTrailDatabase({ storageDir: '/ws/db', create });
    await expect(lazy.get()).rejects.toThrow('boom');
    await expect(lazy.get()).resolves.toBe(good);
  });
});
