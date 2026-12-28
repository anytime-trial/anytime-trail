import type { Logger } from './Logger';

/**
 * 複数の Logger に同じイベントを fan-out する composite logger.
 * primary は必ず呼び、others は best-effort で呼ぶ (primary 失敗時は throw)。
 */
export function combineLoggers(primary: Logger, ...others: Logger[]): Logger {
  const fanOut = <A extends unknown[]>(name: keyof Logger, args: A): void => {
    for (const o of others) {
      try {
        (o[name] as unknown as (...a: A) => void)(...args);
      } catch {
        // best-effort
      }
    }
  };

  const combined: Logger = {
    debug(msg, meta) {
      primary.debug(msg, meta);
      fanOut('debug', [msg, meta]);
    },
    info(msg, meta) {
      primary.info(msg, meta);
      fanOut('info', [msg, meta]);
    },
    warn(msg, meta) {
      primary.warn(msg, meta);
      fanOut('warn', [msg, meta]);
    },
    error(msg, err, meta) {
      primary.error(msg, err, meta);
      fanOut('error', [msg, err, meta]);
    },
    child(scope) {
      const childPrimary = primary.child(scope);
      const childOthers = others.map((o) => o.child(scope));
      return combineLoggers(childPrimary, ...childOthers);
    },
    dispose() {
      try { primary.dispose?.(); } catch { /* best-effort */ }
      for (const o of others) {
        try { o.dispose?.(); } catch { /* best-effort */ }
      }
    },
  };
  return combined;
}
