import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '@nevarro/api-client';
import { useResetPassword } from '@nevarro/hooks';
import { AuthShell } from '../components/public/AuthShell';
import { PasswordInput } from '../components/public/PasswordInput';

const ResetSchema = z
  .object({
    password: z.string().min(8, 'At least 8 characters').max(128),
    confirm: z.string().min(8, 'At least 8 characters').max(128),
  })
  .refine((data) => data.password === data.confirm, {
    message: 'Passwords do not match',
    path: ['confirm'],
  });
type ResetValues = z.infer<typeof ResetSchema>;

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const resetPassword = useResetPassword();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({
    resolver: zodResolver(ResetSchema),
    defaultValues: { password: '', confirm: '' },
  });
  const passwordField = register('password');
  const confirmField = register('confirm');

  const onSubmit = handleSubmit(async ({ password }) => {
    setSubmitError(null);
    try {
      await resetPassword.mutateAsync({ token, password });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setSubmitError('This reset link is invalid or has expired. Request a new one.');
      } else {
        setSubmitError('Something went wrong. Please try again.');
      }
    }
  });

  // No token in the URL — nothing to redeem. Send them back to request one.
  if (!token) {
    return (
      <AuthShell
        title="Invalid reset link"
        subtitle="This link is missing or malformed."
        footer={
          <span>
            Back to{' '}
            <Link to="/login" className="font-medium text-[color:var(--accent)] hover:underline">
              Log in
            </Link>
          </span>
        }
      >
        <p className="text-sm leading-relaxed text-[color:var(--n-700)]">
          Open the link from your reset email, or{' '}
          <Link
            to="/forgot-password"
            className="font-medium text-[color:var(--accent)] hover:underline"
          >
            request a new reset link
          </Link>
          .
        </p>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Password updated" subtitle="You can now log in with your new password.">
        <button
          type="button"
          onClick={() => navigate('/login', { replace: true })}
          className="rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95"
        >
          Go to log in
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Choose a new password"
      subtitle="Pick something you don't use elsewhere."
      footer={
        <span>
          Need a new link?{' '}
          <Link
            to="/forgot-password"
            className="font-medium text-[color:var(--accent)] hover:underline"
          >
            Request one
          </Link>
        </span>
      }
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label="New password"
          error={errors.password?.message}
          input={<PasswordInput autoComplete="new-password" autoFocus {...passwordField} />}
        />
        <Field
          label="Confirm new password"
          error={errors.confirm?.message}
          input={<PasswordInput autoComplete="new-password" {...confirmField} />}
        />
        {submitError ? (
          <p role="alert" className="text-sm text-[color:var(--danger)]">
            {submitError}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95 disabled:opacity-60"
        >
          {isSubmitting ? 'Updating…' : 'Reset password'}
        </button>
      </form>
    </AuthShell>
  );
}

function Field({
  label,
  input,
  error,
}: {
  label: string;
  input: React.ReactNode;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-[color:var(--n-700)]">{label}</span>
      {input}
      {error ? (
        <span role="alert" className="text-xs text-[color:var(--danger)]">
          {error}
        </span>
      ) : null}
    </label>
  );
}
