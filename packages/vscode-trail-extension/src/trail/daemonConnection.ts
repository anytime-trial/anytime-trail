import type { DaemonLifecycleEvent } from '@anytime-markdown/trail-server/daemon';

import { TrailPanel } from './TrailPanel';

export interface DaemonConnection {
  connect(url: string): void;
  /**
   * 接続先なしに戻す。停止中の daemon のポートは別ウィンドウの daemon が取り得るため、
   * 古い URL を使い続けると、別のワークスペースのデータを表示してしまう。
   */
  disconnect(): void;
  handleLifecycle(event: DaemonLifecycleEvent): void;
  dispose(): void;
}

/**
 * このウィンドウが使う daemon の接続先を、利用側（ビューア）へ反映する。
 */
export function createDaemonConnection(options: {
  /** 接続先が決まった直後に呼ぶ。 */
  readonly onConnected?: () => void;
} = {}): DaemonConnection {
  const disconnect = (): void => {
    TrailPanel.setDaemonUrl(undefined);
  };
  return {
    connect(url) {
      TrailPanel.setDaemonUrl(url);
      options.onConnected?.();
    },
    disconnect,
    handleLifecycle(event) {
      if (event.kind === 'crashed' || event.kind === 'gaveUp') disconnect();
    },
    dispose() {
      // 解放するものは無い。context.subscriptions へ積めるように持つ
    },
  };
}
