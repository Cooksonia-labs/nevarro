import { useEffect } from 'react';

const HERO_CLASS = 'reader-hero';
const LOADED_CLASS = 'reader-img-loaded';
const WRAP_CLASS = 'reader-img-wrap';

export interface ImageEnhancerOpts {
  onImageClick: (src: string, alt: string) => void;
}

export function useImageEnhancer(container: HTMLElement | null, opts: ImageEnhancerOpts): void {
  useEffect(() => {
    if (!container) return;
    const imgs = Array.from(container.querySelectorAll('img')) as HTMLImageElement[];

    imgs.forEach((img, idx) => {
      if (!img.loading) img.loading = 'lazy';
      img.decoding = 'async';

      const parent = img.parentElement;
      if (parent && !parent.classList.contains(WRAP_CLASS)) {
        const wrap = document.createElement('span');
        wrap.className = WRAP_CLASS;
        parent.insertBefore(wrap, img);
        wrap.appendChild(img);
      }

      if (img.complete && img.naturalWidth > 0) {
        img.classList.add(LOADED_CLASS);
      } else {
        const onLoad = () => img.classList.add(LOADED_CLASS);
        img.addEventListener('load', onLoad, { once: true });
        img.addEventListener('error', onLoad, { once: true });
      }

      if (idx === 0) img.classList.add(HERO_CLASS);

      img.style.cursor = 'zoom-in';
    });

    function onClick(e: Event) {
      const target = e.target as HTMLElement;
      if (target.tagName !== 'IMG') return;
      const img = target as HTMLImageElement;
      e.preventDefault();
      opts.onImageClick(img.currentSrc || img.src, img.alt || '');
    }
    container.addEventListener('click', onClick);
    return () => container.removeEventListener('click', onClick);
  }, [container, opts]);
}
