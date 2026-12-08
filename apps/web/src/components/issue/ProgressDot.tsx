import { useEffect, useState } from 'react';

export interface ProgressDotProps {
  targetRef?: React.RefObject<HTMLElement | null>;
}

export function ProgressDot({ targetRef }: ProgressDotProps) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let ticking = false;
    function compute() {
      const el = targetRef?.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const viewport = window.innerHeight;
        const total = Math.max(1, rect.height - viewport);
        const scrolled = Math.min(total, Math.max(0, -rect.top));
        setProgress(scrolled / total);
      } else {
        const total = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        setProgress(Math.min(1, Math.max(0, window.scrollY / total)));
      }
      ticking = false;
    }
    function onScroll() {
      if (!ticking) {
        window.requestAnimationFrame(compute);
        ticking = true;
      }
    }
    compute();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [targetRef]);

  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - progress);

  return (
    <div
      aria-hidden
      data-testid="progress-dot"
      data-progress={Math.round(progress * 100)}
      className="pointer-events-none fixed bottom-6 right-6 z-30 print:hidden"
    >
      <svg width="22" height="22" viewBox="0 0 22 22">
        <circle
          cx="11"
          cy="11"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.18"
          strokeWidth="1.5"
        />
        <circle
          cx="11"
          cy="11"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.7"
          strokeWidth="1.5"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 11 11)"
          style={{ transition: 'stroke-dashoffset 80ms linear' }}
        />
      </svg>
    </div>
  );
}
