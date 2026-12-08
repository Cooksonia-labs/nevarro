import { useEffect, useState } from 'react';

export interface TocEntry {
  id: string;
  text: string;
  level: 2 | 3;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function useTableOfContents(container: HTMLElement | null): {
  entries: TocEntry[];
  activeId: string | null;
} {
  const [entries, setEntries] = useState<TocEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    if (!container) return;
    const headings = Array.from(container.querySelectorAll('h2, h3')) as HTMLHeadingElement[];
    const seen = new Set<string>();
    const next: TocEntry[] = headings.map((h, idx) => {
      const text = (h.textContent ?? '').trim();
      const base = slugify(text) || `section-${idx + 1}`;
      let id = base;
      let n = 2;
      while (seen.has(id)) id = `${base}-${n++}`;
      seen.add(id);
      h.id = id;
      return { id, text, level: h.tagName === 'H2' ? 2 : 3 };
    });
    setEntries(next);
    if (next.length > 0) setActiveId(next[0]!.id);

    const observer = new IntersectionObserver(
      (entriesIn) => {
        const visible = entriesIn
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActiveId(visible.target.id);
      },
      { rootMargin: '-20% 0px -70% 0px', threshold: 0 },
    );
    headings.forEach((h) => observer.observe(h));
    return () => observer.disconnect();
  }, [container]);

  return { entries, activeId };
}
