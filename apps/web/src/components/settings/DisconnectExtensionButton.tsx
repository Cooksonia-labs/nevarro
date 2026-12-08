import { useState } from 'react';
import { useApi } from '@nevarro/hooks';
import { ConfirmButton } from '../common/ConfirmButton';
import { useToast } from '../../lib/toast';

/**
 * Revokes every browser-extension token on the account (SECURITY-REVIEW
 * F-30b). They last 90 days and previously had no revocation path short of a
 * password reset. Web and mobile sessions are not affected.
 *
 * Armed rather than one-click: it signs the clipper out in every browser it is
 * installed in, which is easy to do by accident and tedious to undo.
 */
export function DisconnectExtensionButton() {
  const api = useApi();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);

  const disconnect = async () => {
    setBusy(true);
    try {
      await api.revokeExtensionTokens();
      showToast({ variant: 'success', message: 'Browser extension disconnected.' });
    } catch {
      showToast({
        variant: 'error',
        message: 'Couldn’t disconnect the extension. Try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmButton
      label="Disconnect"
      confirmLabel="Click again to disconnect"
      onConfirm={() => void disconnect()}
      disabled={busy}
      data-testid="disconnect-extension"
      className="rounded border px-2.5 py-1 text-xs"
    />
  );
}
