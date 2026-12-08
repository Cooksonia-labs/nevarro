import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useTableOfContents } from '../src/lib/reader/toc';

function Harness({ html }: { html: string }) {
  const ref = (el: HTMLDivElement | null) => {
    if (!el) return;
    if (!el.dataset.populated) {
      el.innerHTML = html;
      el.dataset.populated = 'true';
    }
  };
  return <div data-testid="container" ref={ref} />;
}

function Probe({ container }: { container: HTMLElement | null }) {
  const { entries } = useTableOfContents(container);
  return (
    <ul data-testid="entries">
      {entries.map((e) => (
        <li key={e.id} data-id={e.id} data-level={e.level}>
          {e.text}
        </li>
      ))}
    </ul>
  );
}

describe('useTableOfContents', () => {
  it('builds entries from h2 and h3 inside the container and assigns slugs', () => {
    const { rerender } = render(
      <>
        <Harness html="<h2>Why now?</h2><p>x</p><h3>Background</h3><h2>What we built</h2>" />
        <Probe container={null} />
      </>,
    );

    const container = screen.getByTestId('container') as HTMLDivElement;
    rerender(
      <>
        <Harness html="<h2>Why now?</h2><p>x</p><h3>Background</h3><h2>What we built</h2>" />
        <Probe container={container} />
      </>,
    );

    const items = screen.getByTestId('entries').querySelectorAll('li');
    expect(items.length).toBe(3);
    expect(items[0]?.getAttribute('data-id')).toBe('why-now');
    expect(items[0]?.getAttribute('data-level')).toBe('2');
    expect(items[1]?.getAttribute('data-id')).toBe('background');
    expect(items[1]?.getAttribute('data-level')).toBe('3');
    expect(items[2]?.getAttribute('data-id')).toBe('what-we-built');

    expect(container.querySelector('h2')?.id).toBe('why-now');
    expect(container.querySelector('h3')?.id).toBe('background');
  });

  it('disambiguates duplicate headings', () => {
    const { rerender } = render(
      <>
        <Harness html="<h2>Notes</h2><h2>Notes</h2>" />
        <Probe container={null} />
      </>,
    );
    const container = screen.getByTestId('container') as HTMLDivElement;
    rerender(
      <>
        <Harness html="<h2>Notes</h2><h2>Notes</h2>" />
        <Probe container={container} />
      </>,
    );

    const items = screen.getByTestId('entries').querySelectorAll('li');
    expect(items[0]?.getAttribute('data-id')).toBe('notes');
    expect(items[1]?.getAttribute('data-id')).toBe('notes-2');
  });
});
