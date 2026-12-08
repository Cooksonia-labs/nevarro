import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link } from 'react-router-dom';
import { useForgotPassword } from '@nevarro/hooks';
import { AuthShell } from '../components/public/AuthShell';

const ForgotSchema = z.object({
  email: z.string().email('Enter a valid email'),
});
type ForgotValues = z.infer<typeof ForgotSchema>;

export function ForgotPasswordPage() {
  const forgotPassword = useForgotPassword();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({
    resolver: zodResolver(ForgotSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = handleSubmit(async ({ email }) => {
    setSubmitError(null);
    try {
      await forgotPassword.mutateAsync(email);
      // The API responds identically whether or not the account exists, so
      // we always land on the same confirmation — never leak which emails
      // are registered.
      setSentTo(email);
    } catch {
      setSubmitError('Something went wrong. Please try again.');
    }
  });

  if (sentTo) {
    return (
      <AuthShell
        title="Check your email"
        subtitle="If an account exists, a reset link is on its way."
        footer={
          <span>
            Back to{' '}
            <Link to="/login" className="font-medium text-[color:var(--accent)] hover:underline">
              Log in
            </Link>
          </span>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-[color:var(--n-700)]">
            We sent a password reset link to <strong>{sentTo}</strong>. The link expires in 1 hour.
            If you don't see it, check your spam folder.
          </p>
          <button
            type="button"
            onClick={() => {
              setSentTo(null);
            }}
            className="self-start text-sm font-medium text-[color:var(--accent)] hover:underline"
          >
            Use a different email
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email and we'll send you a reset link."
      footer={
        <span>
          Remembered it?{' '}
          <Link to="/login" className="font-medium text-[color:var(--accent)] hover:underline">
            Log in
          </Link>
        </span>
      }
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label="Email"
          error={errors.email?.message}
          input={
            <input
              type="email"
              autoComplete="email"
              autoFocus
              {...register('email')}
              className="w-full rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
            />
          }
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
          {isSubmitting ? 'Sending…' : 'Send reset link'}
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
