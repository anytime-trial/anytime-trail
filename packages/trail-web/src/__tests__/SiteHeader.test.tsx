import { fireEvent, render, screen } from '@testing-library/react';

import { MESSAGES } from '../app/components/messages';
import { SiteHeader } from '../app/components/SiteHeader';

describe('SiteHeader', () => {
  it('日本語の画面では、クエリを保って /en へのリンクを出す', () => {
    render(
      <SiteHeader locale="ja" mode="light" search="?tab=4&c4level=2" messages={MESSAGES.ja} onToggleTheme={() => {}} />,
    );
    const link = screen.getByRole('link', { name: 'English' });
    expect(link.getAttribute('href')).toBe('/en?tab=4&c4level=2');
    expect(link.getAttribute('hreflang')).toBe('en');
  });

  it('英語の画面では、クエリを保って / へのリンクを出す', () => {
    render(<SiteHeader locale="en" mode="light" search="?tab=1" messages={MESSAGES.en} onToggleTheme={() => {}} />);
    expect(screen.getByRole('link', { name: '日本語' }).getAttribute('href')).toBe('/?tab=1');
  });

  it('テーマのボタンは、押した先のモードを名前にし、aria-pressed を持たない', () => {
    const onToggle = jest.fn();
    const { rerender } = render(
      <SiteHeader locale="ja" mode="light" search="" messages={MESSAGES.ja} onToggleTheme={onToggle} />,
    );
    const button = screen.getByRole('button', { name: MESSAGES.ja.toDark });
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(<SiteHeader locale="ja" mode="dark" search="" messages={MESSAGES.ja} onToggleTheme={onToggle} />);
    expect(screen.getByRole('button', { name: MESSAGES.ja.toLight })).toBeTruthy();
  });
});
