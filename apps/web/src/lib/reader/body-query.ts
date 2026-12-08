import { useQuery } from '@tanstack/react-query';
import { API_BASE } from '../config';
import { sanitizeNewsletterHtml } from './sanitize';

export function issueBodyQueryKey(issueId: string) {
  return ['issue-body', issueId];
}

// The issue body is served (and personalized per-user) by the authenticated
// API endpoint rather than a raw signed URL, so the fetch carries credentials.
export function useIssueBody(issueId: string | null | undefined) {
  return useQuery<string>({
    queryKey: issueId ? issueBodyQueryKey(issueId) : ['issue-body', 'none'],
    enabled: Boolean(issueId),
    staleTime: 60_000,
    queryFn: async () => {
      const url = `${API_BASE.replace(/\/$/, '')}/issues/${encodeURIComponent(issueId!)}/body`;
      let res: Response;
      try {
        res = await fetch(url, { credentials: 'include' });
      } catch (err) {
        console.error('[reader] issue body fetch failed', { url, error: err });
        throw new Error('Failed to load body (network error)', { cause: err });
      }
      if (!res.ok) {
        console.error('[reader] issue body fetch failed', { url, status: res.status });
        throw new Error(`Failed to load body (${res.status})`);
      }
      const raw = await res.text();
      return sanitizeNewsletterHtml(raw);
    },
  });
}
