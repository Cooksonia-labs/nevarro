import { useEffect, useRef } from 'react';

export interface ExtensionInstructionsDialogProps {
  open: boolean;
  onClose: () => void;
}

const STEPS: Array<{ title: string; detail: string }> = [
  {
    title: 'Get the extension folder',
    detail:
      'Ask us for the latest Nevarro Clipper build (a small folder), or build it from the repo with `pnpm --filter @nevarro/extension build`.',
  },
  {
    title: 'Load it in Chrome',
    detail:
      'Open chrome://extensions, switch on Developer mode (top right), click “Load unpacked”, and pick the extension folder.',
  },
  {
    title: 'Or load it in Firefox',
    detail:
      'Open about:debugging, choose “This Firefox”, click “Load Temporary Add-on…”, and select manifest.json inside the folder.',
  },
  {
    title: 'Sign in and clip',
    detail:
      'Click the Nevarro icon, sign in with your Nevarro email and password, then use “Clip this page” — or right-click any link and choose “Save link to Nevarro”.',
  },
];

/**
 * Install walkthrough for the Nevarro Clipper. The extension isn't in the
 * Chrome Web Store yet, so installs are load-unpacked — this dialog owns the
 * user-facing steps until a store listing replaces it.
 */
export function ExtensionInstructionsDialog({ open, onClose }: ExtensionInstructionsDialogProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeButtonRef.current?.focus();
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="extension-instructions-title"
      data-testid="extension-instructions"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="extension-instructions-title" className="text-base font-semibold">
            Install the Nevarro Clipper
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="rounded px-2 py-1 text-sm text-muted hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            ×
          </button>
        </div>
        <p className="mt-2 text-sm text-muted">
          The Clipper saves any web page or link straight to your Nevarro inbox. It&rsquo;s an early
          preview — not in the Chrome Web Store yet — so it installs as an unpacked extension.
        </p>
        <ol className="mt-4 grid grid-cols-1 gap-y-3 text-sm">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--n-100)] font-mono text-xs text-[color:var(--n-700)]">
                {i + 1}
              </span>
              <span>
                <span className="font-medium">{step.title}.</span>{' '}
                <span className="text-neutral-600">{step.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
