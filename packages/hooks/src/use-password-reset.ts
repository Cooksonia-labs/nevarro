import { useMutation } from '@tanstack/react-query';
import { useApi } from './api-context.js';

/**
 * Request a password-reset email. Resolves with the uniform `{ message }`
 * regardless of whether the address has an account, so callers should show
 * the same confirmation either way (no account-existence leak).
 */
export function useForgotPassword() {
  const api = useApi();
  return useMutation({
    mutationFn: (email: string) => api.forgotPassword(email),
  });
}

/** Redeem a reset token and set a new password. Rejects on invalid/expired. */
export function useResetPassword() {
  const api = useApi();
  return useMutation({
    mutationFn: (input: { token: string; password: string }) =>
      api.resetPassword(input.token, input.password),
  });
}
