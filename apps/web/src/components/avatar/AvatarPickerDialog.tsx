import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from '@nevarro/ui';
import { useRemoveAvatar, useUpdateAvatar } from '@nevarro/hooks';
import { AVATAR_CATEGORIES } from '../../lib/avatar/presets';
import {
  spriteToPngDataUrl,
  type AvatarCategory,
  type PixelSprite,
} from '../../lib/avatar/pixel-art';
import { fileToAvatarDataUrl } from '../../lib/avatar-file';
import { PixelAvatar } from './PixelAvatar';

/** Remembers the last-picked preset so we can highlight it on reopen. */
const PRESET_KEY = 'nevarro:avatar:preset';

function readSelectedPreset(): string | null {
  try {
    return localStorage.getItem(PRESET_KEY);
  } catch {
    return null;
  }
}

function writeSelectedPreset(id: string | null): void {
  try {
    if (id) localStorage.setItem(PRESET_KEY, id);
    else localStorage.removeItem(PRESET_KEY);
  } catch {
    /* storage may be unavailable; highlight is best-effort */
  }
}

export interface AvatarPickerDialogProps {
  open: boolean;
  onClose: () => void;
  avatarUrl?: string | null | undefined;
}

/**
 * Profile-picture picker: a gallery of "Nevarro originals" pixel-art presets,
 * plus upload-your-own and remove. Self-contained — it owns the avatar
 * mutations, so callers only toggle `open`. Rendered at the document root so it
 * escapes the account-menu popover's stacking/overflow context.
 */
export function AvatarPickerDialog({ open, onClose, avatarUrl }: AvatarPickerDialogProps) {
  const [category, setCategory] = useState<AvatarCategory>(AVATAR_CATEGORIES[0]!.id);
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const updateAvatar = useUpdateAvatar();
  const removeAvatar = useRemoveAvatar();
  const busy = updateAvatar.isPending || removeAvatar.isPending;

  useEffect(() => {
    if (!open) return undefined;
    setSelectedPreset(readSelectedPreset());
    setError(null);
    closeButtonRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const pickPreset = (sprite: PixelSprite) => {
    setError(null);
    let dataUrl: string;
    try {
      dataUrl = spriteToPngDataUrl(sprite);
    } catch {
      setError("Couldn't render that picture in this browser.");
      return;
    }
    updateAvatar.mutate(dataUrl, {
      onSuccess: () => {
        writeSelectedPreset(sprite.id);
        setSelectedPreset(sprite.id);
        onClose();
      },
      onError: () => setError("Couldn't save your picture — please try again."),
    });
  };

  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      updateAvatar.mutate(dataUrl, {
        onSuccess: () => {
          writeSelectedPreset(null);
          onClose();
        },
        onError: () => setError("Couldn't save your photo — please try again."),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that image file.");
    }
  };

  const onRemove = () => {
    setError(null);
    removeAvatar.mutate(undefined, {
      onSuccess: () => {
        writeSelectedPreset(null);
        setSelectedPreset(null);
        onClose();
      },
      onError: () => setError("Couldn't remove your picture — please try again."),
    });
  };

  const activeSprites = AVATAR_CATEGORIES.find((c) => c.id === category)?.sprites ?? [];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="avatar-picker-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="material-strong flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-[color:var(--material-border)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-5 pb-3">
          <div>
            <h2
              id="avatar-picker-title"
              className="text-lg font-semibold text-[color:var(--n-900)]"
            >
              Choose your picture
            </h2>
            <p className="mt-0.5 text-sm text-[color:var(--text-muted)]">
              Nevarro originals — or bring your own.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)] focus-visible:outline-none"
          >
            <X size={18} />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Picture categories"
          className="flex gap-1 overflow-x-auto px-5 pb-3"
        >
          {AVATAR_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={category === cat.id}
              onClick={() => setCategory(cat.id)}
              className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-none ${
                category === cat.id
                  ? 'bg-[color:var(--accent)] text-[color:var(--n-50)]'
                  : 'text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-5 gap-3 overflow-y-auto px-5 pb-2 sm:grid-cols-6">
          {activeSprites.map((sprite) => {
            const isSelected = selectedPreset === sprite.id;
            return (
              <button
                key={sprite.id}
                type="button"
                disabled={busy}
                onClick={() => pickPreset(sprite)}
                aria-label={sprite.name}
                aria-pressed={isSelected}
                title={sprite.name}
                className={`aspect-square overflow-hidden rounded-full transition-transform hover:scale-105 focus-visible:outline-none disabled:opacity-50 ${
                  isSelected
                    ? 'ring-2 ring-[color:var(--accent)] ring-offset-2 ring-offset-[color:var(--n-50)]'
                    : 'ring-1 ring-[color:var(--n-200)]'
                }`}
              >
                <PixelAvatar sprite={sprite} size={64} className="h-full w-full" />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 border-t border-[color:var(--n-200)] p-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            data-testid="avatar-upload-input"
            onChange={(e) => {
              void onUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] disabled:opacity-50"
          >
            Upload your own
          </button>
          {avatarUrl ? (
            <button
              type="button"
              disabled={busy}
              onClick={onRemove}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-[color:var(--text-muted)] hover:bg-[color:var(--n-100)] disabled:opacity-50"
            >
              Remove
            </button>
          ) : null}
          {busy ? <span className="text-xs text-[color:var(--text-muted)]">Saving…</span> : null}
          {error ? (
            <span role="alert" className="text-xs text-[color:var(--danger)]">
              {error}
            </span>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
