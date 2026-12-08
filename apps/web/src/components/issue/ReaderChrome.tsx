import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from '@nevarro/ui';

export interface ReaderChromeProps {
  senderLabel: string;
  backTo?: string;
  rightSlot?: ReactNode;
}

const SHOW_AT_TOP_PX = 80;
const HIDE_DELTA_PX = 16;
const MOUSE_REVEAL_PX = 24;

export function ReaderChrome({ senderLabel, backTo = '/home', rightSlot }: ReaderChromeProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    let lastY = window.scrollY;
    let ticking = false;

    function update() {
      const y = window.scrollY;
      const delta = y - lastY;
      if (y < SHOW_AT_TOP_PX) {
        setVisible(true);
      } else if (delta > HIDE_DELTA_PX) {
        setVisible(false);
        lastY = y;
      } else if (delta < -HIDE_DELTA_PX) {
        setVisible(true);
        lastY = y;
      }
      ticking = false;
    }

    function onScroll() {
      if (!ticking) {
        window.requestAnimationFrame(update);
        ticking = true;
      }
    }

    function onMouseMove(e: MouseEvent) {
      if (e.clientY <= MOUSE_REVEAL_PX) setVisible(true);
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, []);

  return (
    <div
      data-testid="reader-chrome"
      data-visible={visible ? 'true' : 'false'}
      className={[
        'material fixed inset-x-0 top-0 z-40 print:hidden',
        'border-b border-[color:var(--material-border)]',
        'transition-transform duration-300 ease-ios',
        visible ? 'translate-y-0' : '-translate-y-full',
      ].join(' ')}
    >
      <div className="mx-auto flex h-12 max-w-[1200px] items-center justify-between px-4 md:px-6">
        <Link
          to={backTo}
          aria-label="Back to Home"
          className="inline-flex items-center gap-2 text-xs text-neutral-600 hover:text-neutral-900"
        >
          <ArrowLeft size={14} />
          <span className="hidden sm:inline">Home</span>
        </Link>
        <p className="mx-4 flex-1 truncate text-center text-xs uppercase tracking-[0.14em] text-muted">
          {senderLabel}
        </p>
        <div className="flex items-center gap-1">{rightSlot}</div>
      </div>
    </div>
  );
}
