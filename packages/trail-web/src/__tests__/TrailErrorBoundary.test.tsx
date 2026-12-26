import { fireEvent, render, screen } from '@testing-library/react';

import { MESSAGES } from '../app/components/messages';
import { isChunkLoadError, TrailErrorBoundary } from '../app/components/TrailErrorBoundary';

describe('isChunkLoadError', () => {
  it('チャンクの読み込み失敗を見分ける', () => {
    const named = new Error('x');
    named.name = 'ChunkLoadError';
    expect(isChunkLoadError(named)).toBe(true);
    expect(isChunkLoadError(new Error('Loading chunk 12 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Failed to load chunk /_next/static/a.js'))).toBe(true);
  });

  it('それ以外の例外と null は対象にしない', () => {
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe('TrailErrorBoundary', () => {
  let shouldThrow = true;
  function Flaky() {
    if (shouldThrow) throw new Error('boom');
    return <p>viewer</p>;
  }

  beforeEach(() => {
    shouldThrow = true;
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('例外の内容を表示し、再試行で子を描き直す', () => {
    render(
      <TrailErrorBoundary height="100px" messages={MESSAGES.ja}>
        <Flaky />
      </TrailErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain(MESSAGES.ja.errorTitle);
    expect(screen.getByRole('alert').textContent).toContain('boom');

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.ja.retry }));
    expect(screen.getByText('viewer')).toBeTruthy();
  });
});
