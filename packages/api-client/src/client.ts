import type {
  AlternativeDialogOutcome,
  AlternativesResponse,
  AuthUser,
  CreateClipInput,
  CreateClipResponse,
  CreateEditorialPickInput,
  CreateShareInput,
  CreateShareResponse,
  ListSharesResponse,
  RevokeShareResponse,
  DeleteAccountInput,
  DigestPreference,
  DigestPreferencePatch,
  DigestPreview,
  SavedDigestPreview,
  PinnedStackResponse,
  EditorialPick,
  EmailShareInput,
  EmailShareResponse,
  SendShareResponse,
  ExtensionAuthResponse,
  ListFeedbackResponse,
  SubmitFeedbackInput,
  UpdateFeedbackInput,
  SubmitNewsletterRequestInput,
  InboxPickVerdict,
  InboxSuggestion,
  InboxTopPick,
  IssueDetail,
  IssueEventType,
  ListEditorialPicksResponse,
  IssueCounts,
  ListIssuesParams,
  ListIssuesResponse,
  ListMasterSendersResponse,
  ListNewsletterRequestsResponse,
  ListRecommendationsResponse,
  RegisterMasterSenderInput,
  RegisterMasterSenderResponse,
  LoginInput,
  LoginResponse,
  MessageResponse,
  WaitlistResponse,
  SignupInput,
  NotificationPreference,
  PublicShareResponse,
  PushPlatform,
  WebPushKey,
  WebPushSubscriptionJson,
  WebPushTestResult,
  ReadingHeatmapResponse,
  RecommendationSignal,
  StatsRange,
  StatsResponse,
  SubscriptionsListResponse,
  SubscriptionSummary,
  CancelCandidatesResponse,
  SavingsSummary,
  IntelligenceFeedResponse,
  IntelligenceItem,
  ListIntelligenceParams,
  ListSourcesParams,
  NewsletterSourceDto,
  SourcesListResponse,
  SourceSubscriptionStatus,
  SubscribeToSourceInput,
  SubscribeInput,
  NewsletterAboutParams,
  NewsletterAboutResponse,
  SwapAlternativeResult,
  UnsubscribeCascadeResponse,
  UpdateEditorialPickInput,
  StacksListResponse,
  StackDetail,
  CreateStackInput,
  UpdateStackInput,
  AddStackItemInput,
  SubscribeStackResult,
  PublicStack,
  CommunityStacksResponse,
  ExploreStacksParams,
  SaveStackResult,
  RecentlySavedResponse,
  LibraryListResponse,
} from './types.js';
import type { StackReview, StacksRollup } from './stack-reviews.js';
import {
  parseAskSse,
  type AskConversationDetail,
  type AskConversationSummary,
  type AskMemoryDto,
  type AskStreamEvent,
  type CreateAskConversationInput,
} from './ask.js';

export interface ApiClientOptions {
  baseUrl: string;
  /**
   * Optional async token provider. Mobile uses this to read from expo-secure-store.
   * If it returns a string, the client sends `Authorization: Bearer <token>` and
   * announces itself with `x-client-type: mobile` so the server skips the cookie.
   * Web leaves this unset and relies on the cookie via `credentials: 'include'`.
   */
  getToken?: () => Promise<string | null>;
  /** Called when any request returns 401. Web uses it to clear cached auth state. */
  /**
   * Called on any 401 response. Receives the request path so callers can treat
   * the auth probe (`/auth/me`) as authoritative for logout while shrugging off
   * a stray 401 from some other endpoint.
   */
  onUnauthorized?: (path: string) => void;
  /** Defaults to `'include'` to support cookie sessions on web. */
  credentials?: RequestCredentials;
  /** Override fetch (mostly for tests). */
  fetch?: typeof fetch;
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export interface ApiClient {
  // auth
  getMe(): Promise<AuthUser>;
  login(input: LoginInput): Promise<LoginResponse>;
  signup(input: SignupInput): Promise<LoginResponse>;
  logout(): Promise<void>;
  /**
   * Revoke every session and extension token on the account, on every device,
   * then clear this browser's cookie. The plain `logout` only does the latter.
   */
  logoutEverywhere(): Promise<void>;
  /** Permanently delete the current account. Irreversible. */
  deleteAccount(input: DeleteAccountInput): Promise<void>;
  forgotPassword(email: string): Promise<MessageResponse>;
  resetPassword(token: string, password: string): Promise<MessageResponse>;
  joinWaitlist(
    email: string,
    source?: string,
    metadata?: Record<string, string>,
  ): Promise<WaitlistResponse>;
  setOnboardingStep(step: number): Promise<{ onboardingStep: number }>;
  /** How many accounts signed up with the current user's referral code. */
  getReferralCount(): Promise<{ count: number }>;
  updateAvatar(dataUrl: string): Promise<AuthUser>;
  removeAvatar(): Promise<AuthUser>;
  updateTimezone(timezone: string): Promise<AuthUser>;
  updateUsername(username: string): Promise<AuthUser>;
  /** Persist the user's onboarding topic interests (lowercase category slugs). */
  updateInterests(interests: string[]): Promise<AuthUser>;
  // digest
  getDigestPreference(): Promise<DigestPreference>;
  updateDigestPreference(patch: DigestPreferencePatch): Promise<DigestPreference>;
  getDigestPreview(): Promise<DigestPreview>;
  /** Preview of the weekly saved-issues email (a separate send). */
  getSavedDigestPreview(): Promise<SavedDigestPreview>;
  // issues
  listIssues(params: ListIssuesParams): Promise<ListIssuesResponse>;
  getIssueCounts(): Promise<IssueCounts>;
  listRecentlySaved(params?: { limit?: number }): Promise<RecentlySavedResponse>;
  listLibrary(params?: { limit?: number }): Promise<LibraryListResponse>;
  addToLibrary(issueId: string): Promise<{ addedAt: string }>;
  removeFromLibrary(issueId: string): Promise<{ removed: boolean }>;
  markAllIssuesRead(): Promise<{ marked: number }>;
  getIssue(id: string): Promise<IssueDetail>;
  /** AI summary of an issue (503 if ANTHROPIC_API_KEY isn't configured). */
  getIssueSummary(id: string): Promise<{ summary: string }>;
  recordIssueEvent(issueId: string, type: IssueEventType, readingSeconds?: number): Promise<void>;
  // notifications
  getNotificationPreference(): Promise<NotificationPreference>;
  updateNotificationPreference(patch: NotificationPreference): Promise<NotificationPreference>;
  registerPushToken(token: string, platform: PushPlatform): Promise<void>;
  unregisterPushToken(token: string): Promise<void>;
  getWebPushKey(): Promise<WebPushKey>;
  subscribeWebPush(subscription: WebPushSubscriptionJson): Promise<void>;
  unsubscribeWebPush(endpoint: string): Promise<void>;
  sendTestWebPush(): Promise<WebPushTestResult>;
  // recommendations
  listRecommendations(limit?: number, onboarding?: boolean): Promise<ListRecommendationsResponse>;
  sendRecommendationFeedback(senderId: string, signal: RecommendationSignal): Promise<void>;
  /** Free "what is this newsletter" blurb for the discovery info card, from a
   *  Wikipedia → site-metadata → catalog cascade. Never rejects — returns an
   *  `unavailable` status when no source produced one so the card falls back to
   *  catalog facts. */
  getNewsletterAbout(params: NewsletterAboutParams): Promise<NewsletterAboutResponse>;
  // inbox taste agent
  getInboxTopPick(): Promise<InboxTopPick | null>;
  getInboxSuggestions(limit?: number): Promise<InboxSuggestion[]>;
  sendInboxTopPickFeedback(issueId: string, verdict: InboxPickVerdict): Promise<void>;
  // admin editorial
  listEditorialPicks(): Promise<ListEditorialPicksResponse>;
  createEditorialPick(input: CreateEditorialPickInput): Promise<EditorialPick>;
  updateEditorialPick(id: string, input: UpdateEditorialPickInput): Promise<EditorialPick>;
  deleteEditorialPick(id: string): Promise<void>;
  // product feedback
  submitFeedback(input: SubmitFeedbackInput): Promise<{ id: string }>;
  listFeedback(): Promise<ListFeedbackResponse>;
  updateFeedback(id: string, input: UpdateFeedbackInput): Promise<void>;
  // request an uncarried newsletter
  requestNewsletter(input: SubmitNewsletterRequestInput): Promise<{ id: string }>;
  // admin: review the newsletter-request queue
  listNewsletterRequests(): Promise<ListNewsletterRequestsResponse>;
  setNewsletterRequestHandled(id: string, handled: boolean): Promise<void>;
  // admin: master-address ingest senders
  listMasterSenders(): Promise<ListMasterSendersResponse>;
  registerMasterSender(input: RegisterMasterSenderInput): Promise<RegisterMasterSenderResponse>;
  // stats
  getStats(): Promise<StatsResponse>;
  getReadingHeatmap(range: StatsRange): Promise<ReadingHeatmapResponse>;
  listSubscriptions(): Promise<SubscriptionsListResponse>;
  getSubscriptionSummary(): Promise<SubscriptionSummary>;
  getCancelCandidates(): Promise<CancelCandidatesResponse>;
  getSavings(): Promise<SavingsSummary>;
  /** One-click subscribe to an existing sender (a "For you" recommendation). */
  unsubscribeSubscription(subscriptionId: string): Promise<UnsubscribeCascadeResponse>;
  /**
   * Ask for a headless-browser attempt at one stalled unsubscribe (tier 3).
   *
   * Separate from `unsubscribeSubscription` because it is a separate decision:
   * tier 3 drives a bot through the publisher's own pages, so it only ever runs
   * when the reader has seen tiers 1-2 fail and explicitly asked. 409 when the
   * subscription is not waiting on one; 503 when the operator has the browser
   * tier switched off.
   */
  finishUnsubscribeWithBrowser(subscriptionId: string): Promise<UnsubscribeCascadeResponse>;
  // sources (the subscribable-publication registry)
  listSources(params?: ListSourcesParams): Promise<SourcesListResponse>;
  getSource(id: string): Promise<NewsletterSourceDto>;
  /** One-click subscribe: seeds the feed, then reports where provisioning got to. */
  subscribeToSource(id: string, input?: SubscribeToSourceInput): Promise<SourceSubscriptionStatus>;
  /**
   * The single provisioned subscribe — every surface should use this.
   *
   * The only subscribe. The unprovisioned endpoints this replaced were removed
   * rather than left in place: they recorded no provisioning and never reached
   * the search service, and a method that looks like a subscribe gets used as
   * one.
   */
  subscribe(input: SubscribeInput): Promise<SourceSubscriptionStatus>;
  unsubscribeFromSource(id: string): Promise<SourceSubscriptionStatus>;
  getSourceSubscription(id: string): Promise<SourceSubscriptionStatus>;
  /** Records that the user went off to finish signup. Does not mark it active. */
  ackSourceVerification(id: string): Promise<SourceSubscriptionStatus>;
  // intelligence (AI insights over the editions you subscribe to)
  listIntelligence(params?: ListIntelligenceParams): Promise<IntelligenceFeedResponse>;
  getIssueInsight(issueId: string): Promise<IntelligenceItem>;
  // stacks (curated newsletter collections)
  listStacks(): Promise<StacksListResponse>;
  getStack(id: string): Promise<StackDetail>;
  createStack(input: CreateStackInput): Promise<StackDetail>;
  updateStack(id: string, input: UpdateStackInput): Promise<StackDetail>;
  deleteStack(id: string): Promise<void>;
  addStackItem(id: string, input: AddStackItemInput): Promise<StackDetail>;
  removeStackItem(id: string, itemId: string): Promise<StackDetail>;
  reorderStackItems(id: string, itemIds: string[]): Promise<StackDetail>;
  /** Subscribe the user to every newsletter in one of their stacks. */
  subscribeToStack(id: string): Promise<SubscribeStackResult>;
  /** Fetch a shared stack by its public token (no auth). */
  getPublicStack(token: string): Promise<PublicStack>;
  /** Subscribe the current user to every newsletter in a shared stack. */
  subscribeToPublicStack(token: string): Promise<SubscribeStackResult>;
  /** The stack pinned to the top of Home, or null. */
  getPinnedStack(): Promise<PinnedStackResponse>;
  /** Pin a stack to the top of Home; `null` clears the pin. */
  setPinnedStack(stackId: string | null): Promise<PinnedStackResponse>;
  // community stacks
  saveStack(id: string): Promise<SaveStackResult>;
  unsaveStack(id: string): Promise<SaveStackResult>;
  listSavedStacks(): Promise<CommunityStacksResponse>;
  exploreStacks(params?: ExploreStacksParams): Promise<CommunityStacksResponse>;
  // stack review ("what's happening") — both 503 until ANTHROPIC_API_KEY is set
  getStackReview(id: string): Promise<StackReview>;
  getStacksRollup(): Promise<StacksRollup>;
  // alternatives (cancel flow)
  getAlternatives(fromSenderId: string, limit?: number): Promise<AlternativesResponse>;
  swapAlternative(fromSenderId: string, toSenderId: string): Promise<SwapAlternativeResult>;
  recordAlternativeOutcome(fromSenderId: string, outcome: AlternativeDialogOutcome): Promise<void>;
  // browser extension
  createExtensionToken(): Promise<ExtensionAuthResponse>;
  /** Disconnect every browser-extension install; other sessions are untouched. */
  revokeExtensionTokens(): Promise<void>;
  createClip(input: CreateClipInput): Promise<CreateClipResponse>;
  createClipByUrl(url: string): Promise<CreateClipResponse>;
  getVerdict(signal: VerdictSignal): Promise<Verdict>;
  // shares
  createShare(input: CreateShareInput): Promise<CreateShareResponse>;
  listShares(): Promise<ListSharesResponse>;
  revokeShare(token: string): Promise<RevokeShareResponse>;
  getPublicShare(token: string): Promise<PublicShareResponse>;
  emailShare(input: EmailShareInput): Promise<EmailShareResponse>;
  sendShare(input: EmailShareInput): Promise<SendShareResponse>;
  // ask (grounded, cited chat)
  createAskConversation(input: CreateAskConversationInput): Promise<AskConversationSummary>;
  listAskConversations(): Promise<AskConversationSummary[]>;
  getAskConversation(id: string): Promise<AskConversationDetail>;
  deleteAskConversation(id: string): Promise<void>;
  /** Everything Ask has learned about the reader. */
  listAskMemories(): Promise<AskMemoryDto[]>;
  /** Forget one fact. */
  deleteAskMemory(id: string): Promise<void>;
  /** Forget everything. */
  clearAskMemories(): Promise<void>;
  /** Ask a question. Yields SSE events (sources → tokens|warming_up → done). */
  streamAskMessage(
    conversationId: string,
    content: string,
    signal?: AbortSignal,
  ): AsyncGenerator<AskStreamEvent>;
}

export interface VerdictSignal {
  kind: 'site' | 'mail';
  domain?: string;
  senderEmail?: string;
}
export interface Verdict {
  kind: 'subscribed' | 'new' | 'cheaper' | 'better-value' | 'none';
  newsletter?: { id: string; name: string; domain: string; costCents: number | null };
  alternative?: { id: string; name: string; costCents: number | null; reason: string };
  monthlySavingsCents?: number;
}

export function createApiClient(opts: ApiClientOptions): ApiClient {
  const baseUrl = opts.baseUrl.replace(/\/$/, '');
  const fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const credentials = opts.credentials ?? 'include';
  const isMobile = !!opts.getToken;

  async function request<T>(
    path: string,
    init: RequestInit & { query?: Record<string, string | number | undefined> } = {},
  ): Promise<T> {
    const url = new URL(baseUrl + path);
    if (init.query) {
      for (const [k, v] of Object.entries(init.query)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (isMobile) {
      headers.set('x-client-type', 'mobile');
      const token = await opts.getToken?.();
      if (token) headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await fetchImpl(url.toString(), {
      ...init,
      headers,
      credentials,
    });

    if (res.status === 401) {
      opts.onUnauthorized?.(path);
    }

    if (res.status === 204) {
      return undefined as unknown as T;
    }

    const text = await res.text();
    const body = text ? safeJson(text) : undefined;
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP ${res.status}`, body);
    }
    return body as T;
  }

  return {
    getMe: () => request<AuthUser>('/auth/me'),
    login: (input) =>
      request<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    signup: (input) =>
      request<LoginResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    logout: () => request<void>('/auth/logout', { method: 'POST' }),
    logoutEverywhere: () => request<void>('/auth/logout-everywhere', { method: 'POST' }),
    deleteAccount: (input) =>
      request<void>('/auth/me', { method: 'DELETE', body: JSON.stringify(input) }),
    forgotPassword: (email) =>
      request<MessageResponse>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    resetPassword: (token, password) =>
      request<MessageResponse>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      }),
    joinWaitlist: (email, source, metadata) =>
      request<WaitlistResponse>('/auth/waitlist', {
        method: 'POST',
        body: JSON.stringify({
          email,
          ...(source ? { source } : {}),
          ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {}),
        }),
      }),
    setOnboardingStep: (step) =>
      request<{ onboardingStep: number }>('/auth/onboarding', {
        method: 'PATCH',
        body: JSON.stringify({ step }),
      }),
    getReferralCount: () => request<{ count: number }>('/auth/referrals'),
    updateAvatar: (dataUrl) =>
      request<AuthUser>('/auth/avatar', {
        method: 'PUT',
        body: JSON.stringify({ dataUrl }),
      }),
    removeAvatar: () => request<AuthUser>('/auth/avatar', { method: 'DELETE' }),
    updateTimezone: (timezone) =>
      request<AuthUser>('/auth/timezone', {
        method: 'PUT',
        body: JSON.stringify({ timezone }),
      }),
    updateUsername: (username) =>
      request<AuthUser>('/auth/username', {
        method: 'PUT',
        body: JSON.stringify({ username }),
      }),
    updateInterests: (interests) =>
      request<AuthUser>('/auth/interests', {
        method: 'PUT',
        body: JSON.stringify({ interests }),
      }),

    getDigestPreference: () => request<DigestPreference>('/settings/digest'),
    updateDigestPreference: (patch) =>
      request<DigestPreference>('/settings/digest', {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    getDigestPreview: () => request<DigestPreview>('/digest/preview'),
    getSavedDigestPreview: () => request<SavedDigestPreview>('/digest/saved/preview'),

    listIssues: (params) =>
      request<ListIssuesResponse>('/issues', {
        query: {
          cursor: params.cursor,
          limit: params.limit,
          folder: params.folder,
          tag: params.tag,
          search: params.search,
          filter: params.filter,
          category: params.category,
          sort: params.sort,
          senderId: params.senderId,
        },
      }),
    getIssueCounts: () => request<IssueCounts>('/issues/counts'),
    listRecentlySaved: (params) =>
      request<RecentlySavedResponse>('/issues/recently-saved', {
        query: { limit: params?.limit },
      }),
    listLibrary: (params) =>
      request<LibraryListResponse>('/issues/library', { query: { limit: params?.limit } }),
    addToLibrary: (issueId) =>
      request<{ addedAt: string }>(`/issues/${encodeURIComponent(issueId)}/library`, {
        method: 'POST',
      }),
    removeFromLibrary: (issueId) =>
      request<{ removed: boolean }>(`/issues/${encodeURIComponent(issueId)}/library`, {
        method: 'DELETE',
      }),
    markAllIssuesRead: () => request<{ marked: number }>('/issues/read-all', { method: 'POST' }),
    getIssue: (id) => request<IssueDetail>(`/issues/${encodeURIComponent(id)}`),
    getIssueSummary: (id) =>
      request<{ summary: string }>(`/issues/${encodeURIComponent(id)}/summary`),
    recordIssueEvent: (issueId, type, readingSeconds) =>
      request<void>(`/issues/${encodeURIComponent(issueId)}/events`, {
        method: 'POST',
        body: JSON.stringify({
          type,
          ...(readingSeconds !== undefined ? { readingSeconds } : {}),
        }),
      }),

    getNotificationPreference: () => request<NotificationPreference>('/settings/notifications'),
    updateNotificationPreference: (patch) =>
      request<NotificationPreference>('/settings/notifications', {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    registerPushToken: (token, platform) =>
      request<void>('/push/register', {
        method: 'POST',
        body: JSON.stringify({ token, platform }),
      }),
    unregisterPushToken: (token) =>
      request<void>('/push/unregister', {
        method: 'POST',
        body: JSON.stringify({ token }),
      }),
    getWebPushKey: () => request<WebPushKey>('/push/web/key'),
    subscribeWebPush: (subscription) =>
      request<void>('/push/web/subscribe', {
        method: 'POST',
        body: JSON.stringify(subscription),
      }),
    unsubscribeWebPush: (endpoint) =>
      request<void>('/push/web/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint }),
      }),
    sendTestWebPush: () => request<WebPushTestResult>('/push/web/test', { method: 'POST' }),

    listRecommendations: (limit, onboarding) =>
      request<ListRecommendationsResponse>('/recommendations', {
        // Only send onboarding when true — `z.coerce.boolean` treats any
        // non-empty string as true, so an explicit "false" would misfire.
        query: { limit, ...(onboarding ? { onboarding: 'true' } : {}) },
      }),
    sendRecommendationFeedback: (senderId, signal) =>
      request<void>('/recommendations/feedback', {
        method: 'POST',
        body: JSON.stringify({ senderId, signal }),
      }),
    getNewsletterAbout: (params) =>
      request<NewsletterAboutResponse>('/newsletters/about', { query: { ...params } }),

    getInboxTopPick: () => request<InboxTopPick | null>('/inbox/top-pick'),
    getInboxSuggestions: (limit) =>
      request<InboxSuggestion[]>(`/inbox/suggestions${limit != null ? `?limit=${limit}` : ''}`),
    sendInboxTopPickFeedback: (issueId, verdict) =>
      request<void>('/inbox/top-pick/feedback', {
        method: 'POST',
        body: JSON.stringify({ issueId, verdict }),
      }),

    listEditorialPicks: () => request<ListEditorialPicksResponse>('/admin/editorial'),
    createEditorialPick: (input) =>
      request<EditorialPick>('/admin/editorial', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    updateEditorialPick: (id, input) =>
      request<EditorialPick>(`/admin/editorial/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    deleteEditorialPick: (id) =>
      request<void>(`/admin/editorial/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    submitFeedback: (input) =>
      request<{ id: string }>('/feedback', { method: 'POST', body: JSON.stringify(input) }),
    requestNewsletter: (input) =>
      request<{ id: string }>('/newsletter-requests', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    listFeedback: () => request<ListFeedbackResponse>('/admin/feedback'),
    updateFeedback: (id, input) =>
      request<void>(`/admin/feedback/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    listNewsletterRequests: () =>
      request<ListNewsletterRequestsResponse>('/admin/newsletter-requests'),
    setNewsletterRequestHandled: (id, handled) =>
      request<void>(`/admin/newsletter-requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ handled }),
      }),
    listMasterSenders: () => request<ListMasterSendersResponse>('/admin/senders'),
    registerMasterSender: (input) =>
      request<RegisterMasterSenderResponse>('/admin/senders', {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    getStats: () => request<StatsResponse>('/stats'),
    getReadingHeatmap: (range) =>
      request<ReadingHeatmapResponse>('/stats/heatmap', { query: { range } }),
    listSubscriptions: () => request<SubscriptionsListResponse>('/subscriptions'),
    getSubscriptionSummary: () => request<SubscriptionSummary>('/subscriptions/summary'),
    getCancelCandidates: () =>
      request<CancelCandidatesResponse>('/subscriptions/cancel-candidates'),
    getSavings: () => request<SavingsSummary>('/subscriptions/savings'),
    unsubscribeSubscription: (subscriptionId) =>
      request<UnsubscribeCascadeResponse>(
        `/subscriptions/${encodeURIComponent(subscriptionId)}/unsubscribe`,
        { method: 'POST' },
      ),
    finishUnsubscribeWithBrowser: (subscriptionId) =>
      request<UnsubscribeCascadeResponse>(
        `/subscriptions/${encodeURIComponent(subscriptionId)}/unsubscribe/finish`,
        { method: 'POST' },
      ),

    listSources: ({ excludeSubscribed, ...params } = {}) =>
      // Serialized as the literal `'true'` (never a bare boolean) to match the
      // server's explicit flag parse — see `ListSourcesQuery`. Omitted entirely
      // when off, so "absent" and "opted out" stay the same request.
      request<SourcesListResponse>('/sources', {
        query: { ...params, ...(excludeSubscribed ? { excludeSubscribed: 'true' } : {}) },
      }),
    getSource: (id) => request<NewsletterSourceDto>(`/sources/${encodeURIComponent(id)}`),
    subscribe: (input) =>
      request<SourceSubscriptionStatus>('/subscriptions/subscribe', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    subscribeToSource: (id, input) =>
      request<SourceSubscriptionStatus>(`/sources/${encodeURIComponent(id)}/subscribe`, {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      }),
    unsubscribeFromSource: (id) =>
      request<SourceSubscriptionStatus>(`/sources/${encodeURIComponent(id)}/unsubscribe`, {
        method: 'POST',
      }),
    getSourceSubscription: (id) =>
      request<SourceSubscriptionStatus>(`/sources/${encodeURIComponent(id)}/subscription`),
    ackSourceVerification: (id) =>
      request<SourceSubscriptionStatus>(`/sources/${encodeURIComponent(id)}/verification-ack`, {
        method: 'POST',
        body: JSON.stringify({ acknowledged: true }),
      }),

    listIntelligence: (params) =>
      request<IntelligenceFeedResponse>('/intelligence', { query: { ...params } }),
    getIssueInsight: (issueId) =>
      request<IntelligenceItem>(`/issues/${encodeURIComponent(issueId)}/insight`),

    listStacks: () => request<StacksListResponse>('/stacks'),
    getStack: (id) => request<StackDetail>(`/stacks/${encodeURIComponent(id)}`),
    getStackReview: (id) => request<StackReview>(`/stacks/${encodeURIComponent(id)}/review`),
    getStacksRollup: () => request<StacksRollup>('/stacks/review/rollup'),
    createStack: (input) =>
      request<StackDetail>('/stacks', { method: 'POST', body: JSON.stringify(input) }),
    updateStack: (id, input) =>
      request<StackDetail>(`/stacks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    deleteStack: (id) => request<void>(`/stacks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    addStackItem: (id, input) =>
      request<StackDetail>(`/stacks/${encodeURIComponent(id)}/items`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    removeStackItem: (id, itemId) =>
      request<StackDetail>(
        `/stacks/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`,
        { method: 'DELETE' },
      ),
    reorderStackItems: (id, itemIds) =>
      request<StackDetail>(`/stacks/${encodeURIComponent(id)}/items/reorder`, {
        method: 'PATCH',
        body: JSON.stringify({ itemIds }),
      }),
    subscribeToStack: (id) =>
      request<SubscribeStackResult>(`/stacks/${encodeURIComponent(id)}/subscribe`, {
        method: 'POST',
      }),
    getPublicStack: (token) => request<PublicStack>(`/stack/${encodeURIComponent(token)}`),
    subscribeToPublicStack: (token) =>
      request<SubscribeStackResult>(`/stack/${encodeURIComponent(token)}/subscribe`, {
        method: 'POST',
      }),
    saveStack: (id) =>
      request<SaveStackResult>(`/stacks/${encodeURIComponent(id)}/save`, { method: 'POST' }),
    unsaveStack: (id) =>
      request<SaveStackResult>(`/stacks/${encodeURIComponent(id)}/save`, { method: 'DELETE' }),
    listSavedStacks: () => request<CommunityStacksResponse>('/stacks/saved'),
    getPinnedStack: () => request<PinnedStackResponse>('/stacks/pinned'),
    setPinnedStack: (stackId) =>
      request<PinnedStackResponse>('/stacks/pinned', {
        method: 'PUT',
        body: JSON.stringify({ stackId }),
      }),
    exploreStacks: (params) =>
      request<CommunityStacksResponse>('/stacks/explore', {
        query: { category: params?.category, limit: params?.limit },
      }),

    getAlternatives: (fromSenderId, limit) =>
      request<AlternativesResponse>('/alternatives', {
        query: { fromSenderId, limit },
      }),
    swapAlternative: (fromSenderId, toSenderId) =>
      request<SwapAlternativeResult>('/alternatives/swap', {
        method: 'POST',
        body: JSON.stringify({ fromSenderId, toSenderId }),
      }),
    recordAlternativeOutcome: (fromSenderId, outcome) =>
      request<void>('/alternatives/outcome', {
        method: 'POST',
        body: JSON.stringify({ fromSenderId, outcome }),
      }),

    createExtensionToken: () =>
      request<ExtensionAuthResponse>('/auth/extension', { method: 'POST' }),
    revokeExtensionTokens: () => request<void>('/auth/extension/revoke', { method: 'POST' }),
    createClip: (input) =>
      request<CreateClipResponse>('/clips', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    createClipByUrl: (url) =>
      request<CreateClipResponse>('/clips/by-url', {
        method: 'POST',
        body: JSON.stringify({ url }),
      }),

    getVerdict: (signal) =>
      request<Verdict>('/extension/verdict', {
        method: 'POST',
        body: JSON.stringify(signal),
      }),

    createShare: (input) =>
      request<CreateShareResponse>('/shares', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    listShares: () => request<ListSharesResponse>('/shares'),
    revokeShare: (token) =>
      request<RevokeShareResponse>(`/shares/${encodeURIComponent(token)}`, { method: 'DELETE' }),
    getPublicShare: (token) => request<PublicShareResponse>(`/s/${encodeURIComponent(token)}`),
    emailShare: ({ token, ...body }) =>
      request<EmailShareResponse>(`/shares/${encodeURIComponent(token)}/email`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    sendShare: ({ token, ...body }) =>
      request<SendShareResponse>(`/shares/${encodeURIComponent(token)}/send`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    createAskConversation: (input) =>
      request<AskConversationSummary>('/ask/conversations', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    listAskConversations: () =>
      request<{ conversations: AskConversationSummary[] }>('/ask/conversations').then(
        (r) => r.conversations,
      ),
    getAskConversation: (id) =>
      request<AskConversationDetail>(`/ask/conversations/${encodeURIComponent(id)}`),
    deleteAskConversation: (id) =>
      request<void>(`/ask/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    listAskMemories: () =>
      request<{ memories: AskMemoryDto[] }>('/ask/memories').then((r) => r.memories),
    deleteAskMemory: (id) =>
      request<void>(`/ask/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    clearAskMemories: () => request<void>('/ask/memories', { method: 'DELETE' }),
    async *streamAskMessage(conversationId, content, signal): AsyncGenerator<AskStreamEvent> {
      const headers = new Headers({
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      });
      if (isMobile) {
        headers.set('x-client-type', 'mobile');
        const token = await opts.getToken?.();
        if (token) headers.set('Authorization', `Bearer ${token}`);
      }
      const res = await fetchImpl(
        `${baseUrl}/ask/conversations/${encodeURIComponent(conversationId)}/messages`,
        {
          method: 'POST',
          headers,
          credentials,
          body: JSON.stringify({ content }),
          ...(signal ? { signal } : {}),
        },
      );
      if (res.status === 401) {
        opts.onUnauthorized?.(`/ask/conversations/${conversationId}/messages`);
      }
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '');
        throw new ApiError(res.status, `HTTP ${res.status}`, text ? safeJson(text) : undefined);
      }
      yield* parseAskSse(res.body as ReadableStream<Uint8Array>);
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
