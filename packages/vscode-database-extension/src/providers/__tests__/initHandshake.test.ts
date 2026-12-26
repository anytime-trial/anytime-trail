import { createInitHandshake } from '../initHandshake';

describe('createInitHandshake', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('ready を受けるたびに init を送る（webview の再読込で固まらない）', () => {
    const send = jest.fn();
    const h = createInitHandshake({ send, fallbackMs: 1500 });
    h.onReady();
    expect(send).toHaveBeenCalledTimes(1);
    // webview が作り直され、2 回目の ready が届く
    h.onReady();
    expect(send).toHaveBeenCalledTimes(2);
    h.dispose();
  });

  it('ready が届いたら、フォールバックでは送らない', () => {
    const send = jest.fn();
    const h = createInitHandshake({ send, fallbackMs: 1500 });
    h.onReady();
    jest.advanceTimersByTime(5000);
    expect(send).toHaveBeenCalledTimes(1);
    h.dispose();
  });

  it('ready が届かなければ、フォールバックで 1 回だけ送る', () => {
    const send = jest.fn();
    const h = createInitHandshake({ send, fallbackMs: 1500 });
    jest.advanceTimersByTime(1499);
    expect(send).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    expect(send).toHaveBeenCalledTimes(1);
    h.dispose();
  });

  it('破棄後は送らない', () => {
    const send = jest.fn();
    const h = createInitHandshake({ send, fallbackMs: 1500 });
    h.dispose();
    jest.advanceTimersByTime(5000);
    h.onReady();
    expect(send).not.toHaveBeenCalled();
  });
});
