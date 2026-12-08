import { useMemo } from 'react';
import type { IssueListItem } from '@nevarro/api-client';
import { useIssues } from '@nevarro/hooks';

export function useRelatedFromSender(
  senderId: string,
  currentIssueId: string,
  limit = 2,
): IssueListItem[] {
  const query = useIssues({ filter: 'all' });
  return useMemo(() => {
    if (!query.data) return [];
    return query.data.pages
      .flatMap((p) => p.items)
      .filter((i) => i.sender.id === senderId && i.id !== currentIssueId)
      .slice(0, limit);
  }, [query.data, senderId, currentIssueId, limit]);
}
