import { createDaemonConnection } from '../trail/daemonConnection';
import { TrailPanel } from '../trail/TrailPanel';

const OLD_URL = 'http://localhost:19841';
const NEW_URL = 'http://localhost:19842';

describe('daemonConnection', () => {
  let connection: ReturnType<typeof createDaemonConnection>;

  beforeEach(() => {
    connection = createDaemonConnection();
  });

  afterEach(() => {
    connection.disconnect();
    connection.dispose();
  });

  it.each([
    { kind: 'crashed', code: 1, signal: null, restartInMs: 1000 },
    { kind: 'gaveUp', code: 1, signal: null },
  ] as const)('$kind で接続先を外し、再接続で新しい接続先へ切り替える', (event) => {
    connection.connect(OLD_URL);
    expect(TrailPanel.getDaemonUrl()).toBe(OLD_URL);

    connection.handleLifecycle(event);
    expect(TrailPanel.getDaemonUrl()).toBeUndefined();

    connection.connect(NEW_URL);
    expect(TrailPanel.getDaemonUrl()).toBe(NEW_URL);
  });

  it('接続するまで onConnected を呼ばず、接続のたびに 1 回呼ぶ', () => {
    const onConnected = jest.fn();
    const other = createDaemonConnection({ onConnected });
    expect(onConnected).not.toHaveBeenCalled();

    other.connect(NEW_URL);
    other.dispose();
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  it('接続先を外しても、ログを daemon へ送らない（ログの DB 保存は廃止した）', () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      connection.connect(NEW_URL);
      connection.disconnect();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
