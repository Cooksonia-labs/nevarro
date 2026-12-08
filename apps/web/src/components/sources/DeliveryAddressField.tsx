import { useEffect, useRef, useState } from 'react';
import { HomeIcons } from '@nevarro/ui';

export interface DeliveryAddressFieldProps {
  /** The caller's own alias for this publication. */
  address: string;
  /** One line above the field saying what to do with it. */
  instruction: string;
}

/**
 * The reader's own address for one publication, with a copy button.
 *
 * This is the piece that was missing from the `VERIFICATION_REQUIRED` handoff:
 * the modal opened the publisher's signup page and handed over nothing, so the
 * only address the reader had to type was their personal one — and the edition
 * then never reached Nevarro. An honest handoff has to include the address.
 *
 * Rendered as a **read-only input rather than a `<p>`** on purpose: on a phone,
 * where the copy button is most needed and clipboard permissions are least
 * predictable, an input is selectable and long-pressable. `readOnly` (not
 * `disabled`) keeps it focusable and keeps its text at full contrast.
 *
 * The copy button degrades rather than lies — if `navigator.clipboard` is absent
 * or rejects (insecure context, denied permission), it selects the text and says
 * "Copy failed — select and copy" instead of flashing a false "Copied".
 */
export function DeliveryAddressField({ address, instruction }: DeliveryAddressFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);

  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(address);
      setState('copied');
    } catch {
      inputRef.current?.select();
      setState('failed');
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 4000);
  }

  return (
    <div className="mt-4" data-testid="delivery-address-field">
      <p className="text-sm text-[color:var(--n-700)]">{instruction}</p>
      <div className="mt-2 flex items-center gap-2">
        <input
          ref={inputRef}
          readOnly
          value={address}
          aria-label="Your delivery address for this publication"
          data-testid="delivery-address-value"
          onFocus={(e) => e.currentTarget.select()}
          className="min-w-0 flex-1 rounded-xl border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3 py-2 font-mono text-xs text-[color:var(--n-900)]"
        />
        <button
          type="button"
          onClick={copy}
          data-testid="delivery-address-copy"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[color:var(--n-300)] px-3 py-2 text-sm font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-200)]"
        >
          {state === 'copied' ? (
            <>
              <span className="text-[color:var(--success)]" aria-hidden="true">
                <HomeIcons.Check size={16} strokeWidth={2.25} />
              </span>
              Copied
            </>
          ) : (
            'Copy'
          )}
        </button>
      </div>
      {/*
        `role="status"` rather than a silent swap: the button label changing is
        invisible to a screen reader that has already moved past it.
      */}
      <p role="status" className="mt-1.5 min-h-[1rem] text-xs text-[color:var(--text-muted)]">
        {state === 'copied' ? 'Copied to your clipboard.' : null}
        {state === 'failed' ? 'Copy failed — the address is selected, copy it manually.' : null}
      </p>
    </div>
  );
}
