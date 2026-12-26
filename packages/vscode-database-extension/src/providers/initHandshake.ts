export interface InitHandshake {
  /** webview から ready を受けたときに呼ぶ。呼ばれるたびに init を送る。 */
  onReady(): void;
  dispose(): void;
}

export interface InitHandshakeOptions {
  /** init を webview へ送る。 */
  readonly send: () => void;
  /** ready が一度も届かないとき、この時間の経過後に 1 回だけ送る。 */
  readonly fallbackMs: number;
}

/**
 * webview の ready を待って init を送る handshake。
 *
 * init は ready のたびに送り直す。webview は再読込（Reload Webviews・別ウィンドウへの移動）で
 * 作り直され、そのたびに ready を送ってくる。送信を 1 回に制限すると、作り直された webview が
 * 「Loading database...」のまま戻らない。
 */
export function createInitHandshake(opts: InitHandshakeOptions): InitHandshake {
  let disposed = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    fallbackTimer = undefined;
    opts.send();
  }, opts.fallbackMs);

  const clearFallback = (): void => {
    if (fallbackTimer === undefined) return;
    clearTimeout(fallbackTimer);
    fallbackTimer = undefined;
  };

  return {
    onReady: () => {
      if (disposed) return;
      clearFallback();
      opts.send();
    },
    dispose: () => {
      disposed = true;
      clearFallback();
    },
  };
}
