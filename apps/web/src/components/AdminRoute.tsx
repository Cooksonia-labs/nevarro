import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@nevarro/hooks';
import { LoadingState } from '@nevarro/ui';

export function AdminRoute({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <main className="mx-auto max-w-2xl p-6">
        <LoadingState ariaLabel="Checking admin access" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (!user?.isAdmin) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
