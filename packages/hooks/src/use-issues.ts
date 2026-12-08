import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, QueryKey } from '@tanstack/react-query';
import {
  EVENT_TO_STATE,
  type IssueCounts,
  type IssueDetail,
  type IssueEventType,
  type IssueFilter,
  type IssueSort,
  type IssueState,
  type ListIssuesParams,
  type ListIssuesResponse,
} from '@nevarro/api-client';
import { useApi } from './api-context.js';

export interface IssueQueryFilters {
  folder?: string;
  tag?: string;
  search?: string;
  filter?: IssueFilter;
  category?: string;
  sort?: IssueSort;
  senderId?: string;
}

export function issuesQueryKey(filters: IssueQueryFilters): QueryKey {
  return [
    'issues',
    {
      folder: filters.folder ?? null,
      tag: filters.tag ?? null,
      search: filters.search ?? null,
      filter: filters.filter ?? 'inbox',
      category: filters.category ?? null,
      sort: filters.sort ?? 'newest',
      senderId: filters.senderId ?? null,
    },
  ];
}

export function issueCountsQueryKey(): QueryKey {
  return ['issues', 'counts'];
}

export function issueDetailQueryKey(id: string): QueryKey {
  return ['issue', id];
}

export function useIssues(filters: IssueQueryFilters) {
  const api = useApi();
  return useInfiniteQuery<
    ListIssuesResponse,
    Error,
    InfiniteData<ListIssuesResponse>,
    QueryKey,
    string | undefined
  >({
    queryKey: issuesQueryKey(filters),
    queryFn: ({ pageParam }) => {
      const params: ListIssuesParams = { limit: 100 };
      if (pageParam) params.cursor = pageParam;
      if (filters.folder) params.folder = filters.folder;
      if (filters.tag) params.tag = filters.tag;
      if (filters.search) params.search = filters.search;
      if (filters.filter) params.filter = filters.filter;
      if (filters.category) params.category = filters.category;
      if (filters.sort) params.sort = filters.sort;
      if (filters.senderId) params.senderId = filters.senderId;
      return api.listIssues(params);
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Per-folder counts for the inbox tabs. */
export function useIssueCounts() {
  const api = useApi();
  return useQuery<IssueCounts>({
    queryKey: issueCountsQueryKey(),
    queryFn: () => api.getIssueCounts(),
    staleTime: 30_000,
  });
}

/** Mark every unread inbox issue as read; refreshes lists + counts. */
export function useMarkAllRead() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation<{ marked: number }, Error, void>({
    mutationFn: () => api.markAllIssuesRead(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}

/** On-demand AI summary of an issue (drives the "Listen" control). */
export function useIssueSummary() {
  const api = useApi();
  return useMutation<{ summary: string }, Error, string>({
    mutationFn: (issueId) => api.getIssueSummary(issueId),
  });
}

export function useIssue(id: string | null) {
  const api = useApi();
  return useQuery<IssueDetail>({
    queryKey: id ? issueDetailQueryKey(id) : ['issue', 'none'],
    queryFn: () => api.getIssue(id!),
    enabled: !!id,
  });
}

interface IssueEventInput {
  issueId: string;
  type: IssueEventType;
  readingSeconds?: number;
}

export function useIssueEvent(filters: IssueQueryFilters) {
  const api = useApi();
  const queryClient = useQueryClient();
  const key = issuesQueryKey(filters);

  return useMutation<
    void,
    Error,
    IssueEventInput,
    { previous: InfiniteData<ListIssuesResponse> | undefined }
  >({
    mutationFn: ({ issueId, type, readingSeconds }) =>
      api.recordIssueEvent(issueId, type, readingSeconds),
    onMutate: async ({ issueId, type }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<InfiniteData<ListIssuesResponse>>(key);

      const newState: IssueState | null = type === 'OPENED' ? null : EVENT_TO_STATE[type];

      queryClient.setQueryData<InfiniteData<ListIssuesResponse>>(key, (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === issueId && newState ? { ...item, state: newState } : item,
            ),
          })),
        };
      });

      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(key, context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
      // Folder tab badges and the document title show the unread count;
      // read/archive/save events all move it.
      queryClient.invalidateQueries({ queryKey: issueCountsQueryKey() });
      // Save and archive both move an edition in or out of the Recently saved
      // rail, so it cannot be left showing the pre-event answer.
      queryClient.invalidateQueries({ queryKey: ['issues', 'recently-saved'] });
    },
  });
}

export function recentlySavedQueryKey(limit: number): QueryKey {
  return ['issues', 'recently-saved', limit];
}

/**
 * The Recently saved rail's data.
 *
 * A separate query from `useIssues({filter:'saved'})` on purpose — that one is
 * ordered by arrival and filtered after pagination, so it answers a different
 * question. Saving or archiving anything invalidates this key, because both
 * events can move an edition in or out of the saved set.
 */
export function useRecentlySaved(limit = 12) {
  const api = useApi();
  return useQuery({
    queryKey: recentlySavedQueryKey(limit),
    queryFn: () => api.listRecentlySaved({ limit }),
  });
}
