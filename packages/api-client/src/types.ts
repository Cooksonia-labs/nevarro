/**
 * `onboardingStep` once first-run is finished. Mirrors `ONBOARDING_COMPLETE_STEP`
 * in `apps/api/src/services/onboarding-service.ts`, which clamps the value and
 * seeds the welcome issue on crossing it. Lives here so every client compares
 * against the same number instead of re-declaring a local literal.
 */
export const ONBOARDING_COMPLETE_STEP = 3;

export interface AuthUser {
  id: string;
  email: string;
  /** Unique handle chosen after registration, or null until set. */
  username: string | null;
  // No `flimsiAddress`. The per-user delivery address is internal ingestion
  // plumbing and is never sent to a client — see `toUserResponse` in
  // `apps/api/src/schemas/auth.ts` for why.
  onboardingStep: number;
  timezone: string;
  /** Topics picked at onboarding (lowercase category slugs); seeds recommendations. */
  interests: string[];
  /** UI language captured at signup ("en" | "fr"); the app renders EN-only today. */
  locale: string;
  isAdmin: boolean;
  /** Profile picture as a small data URL, or null when unset. */
  avatarUrl: string | null;
  /** Shareable referral code; used to build the `/signup?ref=<code>` link. */
  referralCode: string;
  /** Whether the account has a password set (false for OAuth-only accounts). */
  hasPassword: boolean;
  /**
   * The account's *effective* tier — a FREE account inside an open referral
   * credit window reports PAID, matching what the server's plan guard enforces.
   * `GROUP` is a cut tier retained in the database; treat it as PAID.
   */
  plan: UserPlanTier;
  /** ISO end of an open referral-credit window. */
  paidUntil: string | null;
}

/**
 * Plan tiers as stored. The product sells two — Free and Pro — where Pro is
 * `PAID`; `GROUP` is a cut tier kept in the enum so it can return without a
 * migration. Display names live in the web app, not here.
 */
export type UserPlanTier = 'FREE' | 'PAID' | 'GROUP';

export interface LoginInput {
  email: string;
  password: string;
  /** Persist the session across browser restarts ("Remember me"). Login only. */
  rememberMe?: boolean;
}

export interface SignupInput {
  email: string;
  password: string;
  /** IANA timezone detected from the browser, stored on the new account. */
  timezone?: string;
  /** Marketing-site language at signup ("en" | "fr"); unknown values fall back to "en". */
  locale?: string;
  /** UTM attribution captured off the landing URL, persisted to `signup_attribution`. */
  metadata?: Record<string, string>;
  /** Referral code from a `/signup?ref=<code>` link, credited on signup. */
  ref?: string;
  /**
   * Path of the first page of the visit — query string dropped and share tokens
   * redacted client-side before it is ever stored. See `lib/attribution.ts`.
   */
  landingPath?: string;
  /** Host of `document.referrer`, never the full URL. Absent means direct. */
  referrerHost?: string;
}

export interface LoginResponse {
  user: AuthUser;
  token?: string;
}

/** Confirming an irreversible account deletion. Password accounts send the
 *  current `password`; OAuth-only accounts send `confirmEmail` (their exact
 *  email) instead. */
export interface DeleteAccountInput {
  password?: string;
  confirmEmail?: string;
}

/** Generic `{ message }` envelope for endpoints that only confirm an action. */
export interface MessageResponse {
  message: string;
}

/**
 * Result of joining the pre-launch waitlist. `created` is false when the email
 * was already on the list — the request still succeeds (idempotent).
 */
export interface WaitlistResponse {
  created: boolean;
}

export type IssueState = 'unread' | 'read' | 'saved' | 'snoozed' | 'archived' | 'unsubscribed';
export type IssueFilter = 'inbox' | 'unread' | 'today' | 'saved' | 'snoozed' | 'archived' | 'all';
export type IssueSort = 'newest' | 'oldest';
export type IssueEventType = 'SAVED' | 'SNOOZED' | 'ARCHIVED' | 'UNSUBSCRIBED' | 'READ' | 'OPENED';
export type IssueKind = 'newsletter' | 'web_clip' | 'shared';

export interface IssueSender {
  id: string;
  fromName: string;
  fromEmail: string;
  domain: string;
  category: string | null;
}

/**
 * How much of the edition we hold. Mirrors the `IssueBodyState` Prisma enum.
 *
 * The distinction that matters to a client: `readTimeSeconds` is always a
 * correct measurement of the *stored body*, but for `PENDING` and
 * `EXCERPT_ONLY` that body is a feed excerpt rather than the article. Only
 * `FEED_FULL` and `HYDRATED` may be rendered as "N min read" — see
 * `issueLengthLabel` in the web app. Rendering a read time for the other two is
 * the bug this field exists to make impossible.
 */
export type IssueBodyState = 'FEED_FULL' | 'PENDING' | 'HYDRATED' | 'EXCERPT_ONLY';

export interface IssueListItem {
  id: string;
  subject: string;
  snippet: string | null;
  receivedAt: string;
  state: IssueState;
  kind: IssueKind;
  sourceUrl: string | null;
  author: string | null;
  publishedAt: string | null;
  folder: string | null;
  tags: string[];
  costCents: number | null;
  /**
   * Dollars-per-read for a paid subscription this month (monthly price ÷ issues
   * opened this month). Null unless the sub is paid and has ≥3 opens this month,
   * so a single open can't show a misleadingly huge number.
   */
  costPerRead: number | null;
  readTimeSeconds: number | null;
  bodyState: IssueBodyState;
  sender: IssueSender;
}

export interface IssueShareSummary {
  token: string;
  url: string;
  viewCount: number;
  expiresAt: string;
}

export interface IssueDetail extends IssueListItem {
  htmlUrl: string;
  htmlUrlExpiresAt: string;
  share: IssueShareSummary | null;
  /** For kind=shared: the personal note the sharer attached, if any. */
  sharedNote?: string | null;
}

export interface CreateShareInput {
  issueId: string;
  expiryDays?: number;
}

export interface CreateShareResponse {
  token: string;
  url: string;
  expiresAt: string;
  viewCount: number;
  expiryDays: number;
}

/** Lifecycle of a share link, as the owner sees it in their own list. */
export type ShareStatus = 'active' | 'expired' | 'revoked';

/**
 * A share the signed-in user created. Expired and revoked links are included
 * on purpose — "what have I shared" cannot be answered by a list that hides
 * everything already dead.
 */
export interface OwnedShare {
  id: string;
  token: string;
  url: string;
  issueId: string;
  subject: string;
  senderName: string;
  status: ShareStatus;
  viewCount: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface ListSharesResponse {
  shares: OwnedShare[];
}

export interface RevokeShareResponse {
  revokedAt: string;
  /**
   * In-app copies this link had delivered to other readers' inboxes, removed
   * by the revoke. Emailed copies cannot be recalled; their link stops working.
   */
  retractedCopies: number;
}

export interface PublicShareResponse {
  subject: string;
  receivedAt: string;
  sender: {
    fromName: string;
    fromEmail: string;
    domain: string;
  };
  htmlBody: string;
  viewCount: number;
}

export interface EmailShareInput {
  token: string;
  recipientEmail: string;
  personalNote?: string;
}

export interface SendShareResponse {
  queued: boolean;
}

export interface EmailShareResponse {
  to: string;
  subject: string;
}

export interface ListIssuesParams {
  cursor?: string;
  limit?: number;
  folder?: string;
  tag?: string;
  search?: string;
  filter?: IssueFilter;
  /** Restrict to a single newsletter category. */
  category?: string;
  /** Newest-first (default) or oldest-first. */
  sort?: IssueSort;
  /** Restrict to a single sender ("from this sender" filter). */
  senderId?: string;
}

export interface ListIssuesResponse {
  items: IssueListItem[];
  nextCursor: string | null;
}

/** Per-folder counts for the inbox tabs (GET /issues/counts). */
/**
 * A saved edition plus **when it was saved**. `IssueListItem` carries
 * `receivedAt` only, so a "recently saved" surface cannot order or label itself
 * without this.
 */
export interface RecentlySavedItem extends IssueListItem {
  savedAt: string;
  /** Already in the reader's library — the Keep control renders from this. */
  kept: boolean;
}

export interface RecentlySavedResponse {
  items: RecentlySavedItem[];
}

/**
 * An edition the reader deliberately **kept** — the durable half of "saved".
 * Distinct from `RecentlySavedItem`: that timestamp comes from a transient
 * `SAVED` event, this one from a durable library row.
 */
export interface KeptIssueItem extends IssueListItem {
  keptAt: string;
}

export interface LibraryListResponse {
  items: KeptIssueItem[];
}

export interface IssueCounts {
  inbox: number;
  saved: number;
  snoozed: number;
  archived: number;
  all: number;
  unread: number;
}

export type PushPlatform = 'ios' | 'android';

export interface NotificationPreference {
  notifyOnNewIssues: boolean;
}

/** A browser `PushSubscription.toJSON()` payload sent to the API. */
export interface WebPushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface WebPushKey {
  publicKey: string;
}

export interface WebPushTestResult {
  sent: number;
}

export const EVENT_TO_STATE: Record<Exclude<IssueEventType, 'OPENED'>, IssueState> = {
  SAVED: 'saved',
  SNOOZED: 'snoozed',
  ARCHIVED: 'archived',
  UNSUBSCRIBED: 'unsubscribed',
  READ: 'read',
};

export type RecommendationSignal = 'UP' | 'DOWN';

export interface Recommendation {
  senderId: string;
  sender: IssueSender;
  isEditorial: boolean;
  editorialBlurb: string | null;
  score: number;
  components: {
    cf: number;
    content: number;
    editorial: number;
    /** Normalised global popularity (0..1); non-zero only for cold-start backfill picks. */
    popularity: number;
  };
}

export interface ListRecommendationsResponse {
  items: Recommendation[];
}

export type InboxPickVerdict = 'up' | 'down' | 'dismiss';

export interface InboxTopPick {
  issueId: string;
  subject: string;
  reason: string;
  score: number;
  sender: { id: string; fromName: string; domain: string };
}

/**
 * One row in the inbox "Suggestions" tab — a full inbox issue (renders with the
 * same row as the list) plus the taste model's per-issue "why".
 */
export interface InboxSuggestion extends IssueListItem {
  reason: string;
}

export interface EditorialPick {
  id: string;
  senderId: string;
  blurb: string;
  isActive: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
  sender: IssueSender;
}

export type FeedbackCategory = 'IDEA' | 'BUG' | 'OTHER';

/**
 * Longest feedback message the API will accept, counted after trimming.
 * Mirrors `FEEDBACK_MESSAGE_MAX` in `apps/api/src/schemas/feedback.ts`, which is
 * the authoritative check — this copy exists so the composer can show a counter
 * and refuse to send rather than posting a body it knows will 400.
 */
export const FEEDBACK_MESSAGE_MAX = 2000;

/** Private triage state of a submission — admin-only, never shown to the submitter. */
export type FeedbackStatus = 'RECEIVED' | 'PLANNED' | 'SHIPPED' | 'DECLINED';

export interface SubmitFeedbackInput {
  category: FeedbackCategory;
  message: string;
}

/** One row in the admin product-feedback review list. */
export interface FeedbackItem {
  id: string;
  category: FeedbackCategory;
  message: string;
  handled: boolean;
  status: FeedbackStatus;
  reply: string | null;
  repliedAt: string | null;
  createdAt: string;
  user: { id: string; email: string };
}

export interface ListFeedbackResponse {
  items: FeedbackItem[];
}

/** Admin patch — every field optional; `reply: null` retracts a reply. */
export interface UpdateFeedbackInput {
  handled?: boolean;
  status?: FeedbackStatus;
  reply?: string | null;
}

/** Body for requesting a newsletter Nevarro doesn't yet carry. */
export interface SubmitNewsletterRequestInput {
  query: string;
  note?: string;
}

/** One row in the admin newsletter-request review queue. */
export interface NewsletterRequestItem {
  id: string;
  query: string;
  note: string | null;
  handled: boolean;
  createdAt: string;
  user: { id: string; email: string };
}

export interface ListNewsletterRequestsResponse {
  items: NewsletterRequestItem[];
}

/** One row in the admin master-subscribed-senders list (master-address ingest). */
export interface MasterSenderItem {
  senderId: string;
  fromEmail: string;
  fromName: string;
  sentinelFirstName: string;
  sentinelLastName: string | null;
  status: string;
  subscribedAt: string;
}

export interface ListMasterSendersResponse {
  items: MasterSenderItem[];
}

/** Register a sender Nevarro carries via the master ingest address. `sentinelFirstName`
 *  falls back to the server's `SENTINEL_FIRST_NAME` when omitted. */
export interface RegisterMasterSenderInput {
  fromEmail: string;
  fromName: string;
  domain?: string;
  sentinelFirstName?: string;
  sentinelLastName?: string;
}

export interface RegisterMasterSenderResponse {
  senderId: string;
  masterSubscriptionId: string;
}

export interface CreateEditorialPickInput {
  senderId: string;
  blurb: string;
  position?: number;
  isActive?: boolean;
}

export interface UpdateEditorialPickInput {
  blurb?: string;
  position?: number;
  isActive?: boolean;
}

export interface ListEditorialPicksResponse {
  items: EditorialPick[];
}

export interface AlternativeSender {
  id: string;
  fromName: string;
  fromEmail: string;
  domain: string;
  category: string | null;
  costCents: number | null;
  avgReadSeconds: number | null;
  similarityScore: number;
}

export interface AlternativesResponse {
  fromSender: {
    id: string;
    fromName: string;
    category: string | null;
    costCents: number | null;
    avgReadSeconds: number | null;
    hasEmbedding: boolean;
  };
  alternatives: AlternativeSender[];
}

export type AlternativeDialogOutcome = 'DISMISSED' | 'UNSUBSCRIBED';

export interface SwapAlternativeResult {
  unsubscribedId: string;
  subscribedId: string;
}

/** One ranked newsletter from the Python search service's /discover endpoint. */
/** A paid plan a newsletter offers. Nevarro never charges — the portal surfaces
 * the plan and hands off to the provider's own checkout (`url`). */
export interface NewsletterPlan {
  label: string;
  priceCents: number;
  /** "month" | "year" | "one-time". */
  period: string;
  url: string;
}

export interface NewsletterSearchResult {
  id: string;
  name: string;
  domain: string;
  signupUrl: string;
  provider: string;
  category: string;
  description: string;
  /** Where the newsletter is rooted ("Global" for worldwide ones). */
  region: string;
  /** Estimated real-world readership — drives the popularity sort + flame. */
  subscribers: number;
  /** Widely read → show the popular flag. */
  hot: boolean;
  /** Year the newsletter launched (its first issue), e.g. "2013". Empty when
   *  unknown — surfaced in the discovery hover-card. */
  founded?: string;
  /** The writer(s) behind it, e.g. "Matt Levine" — shown as "by …" in results.
   *  Empty when staff-written or unknown. */
  author?: string;
  score: number;
  /** Whether the current user has this newsletter in their catalog memory. */
  subscribed: boolean;
  /** Paid newsletters open the payment portal on subscribe. */
  paid: boolean;
  /** Price options shown in the portal (empty for free newsletters). */
  plans: NewsletterPlan[];
}

/** A discovery region + how many catalog newsletters it holds (for the chips). */
export interface NewsletterRegion {
  region: string;
  count: number;
}

// --- entity search (the /search endpoint: creators + publications) -----------

export interface EntitySocial {
  platform: string;
  url: string;
}

export interface RelatedEntity {
  id: string;
  type: string;
  name: string;
}

export interface EntityPublicationBrief {
  id: string;
  name: string;
  domain: string;
  signupUrl: string;
  platform: string;
  subscribers: number;
}

export interface EntityContentBrief {
  id: string;
  title: string;
  summary: string;
  url: string;
  publishedAt: string;
}

/**
 * A resolved entity — a creator (person/org) or a publication — with its
 * connections. Creator fields (website/social/publications/related) and
 * publication fields (domain/creator/…) are always present (server defaults);
 * `type` says which to read.
 */
export interface EntitySearchResult {
  id: string;
  type: 'creator' | 'publication';
  name: string;
  description: string;
  score: number;
  topics: string[];
  // Creator
  image: string;
  website: string;
  social: EntitySocial[];
  publications: EntityPublicationBrief[];
  related: RelatedEntity[];
  // Publication
  domain: string;
  signupUrl: string;
  platform: string;
  category: string;
  subscribers: number;
  creator: RelatedEntity | null;
  // What this entity has published recently
  content: EntityContentBrief[];
}

export interface EntitySearchResponse {
  query: string;
  intent: string;
  count: number;
  results: EntitySearchResult[];
}

/**
 * A short, encyclopedia-style "what is this newsletter" blurb for the discovery
 * info card. The `summary` comes from a free cascade — Wikipedia, then the
 * newsletter's own site metadata, then our curated catalog copy — so it's almost
 * always present. `founder`/`launchYear` are null unless known (never guessed)
 * and prefer verified catalog facts. `sourceUrl`/`sourceLabel` attribute the
 * blurb ("Wikipedia" + page, or the site domain); both null for our own copy.
 */
export interface NewsletterAbout {
  summary: string;
  founder: string | null;
  launchYear: string | null;
  topics: string[];
  sourceUrl: string | null;
  sourceLabel: string | null;
}

/**
 * Discriminated so the hover card can degrade gracefully: `unavailable` (no
 * source produced a blurb, or a lookup hiccup) means "show only the catalog
 * facts we already have" — it isn't an error the UI should surface.
 */
export type NewsletterAboutResponse =
  | { status: 'ok'; about: NewsletterAbout }
  | { status: 'unavailable' };

/** What the discovery card knows about a newsletter, passed as grounding. */
export interface NewsletterAboutParams {
  domain: string;
  name: string;
  description?: string | undefined;
  author?: string | undefined;
  founded?: string | undefined;
  category?: string | undefined;
  region?: string | undefined;
}

/** A newsletter found by the live internet search (Brave), not the catalog. */
export interface WebNewsletterResult {
  id: string;
  name: string;
  domain: string;
  description: string;
  url: string;
}

export interface WebNewsletterSearchResponse {
  query: string;
  count: number;
  /** False when no search API key is configured — the UI hides the section. */
  configured: boolean;
  /**
   * `'ok'` normally; `'unavailable'` when the live web provider couldn't be
   * reached after retries — lets the UI distinguish a real outage from a genuine
   * no-match instead of showing an empty list either way.
   */
  status: 'ok' | 'unavailable';
  results: WebNewsletterResult[];
}

/** A standing discovery alert: notify me about new matches for this query+region. */
export interface AlertFollow {
  id: string;
  query: string;
  region: string | null;
  createdAt: string;
}

/** A discovery notification (a matched newsletter or an alert confirmation). */
export interface DiscoveryNotification {
  id: string;
  title: string;
  body: string;
  newsletterId: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationList {
  notifications: DiscoveryNotification[];
  unreadCount: number;
}

/**
 * How the search service's live web leg fared for this query.
 *
 * - `ok` — it ran to a natural stop (or is switched off).
 * - `degraded` — some pages landed, then it failed or ran out of budget.
 * - `unavailable` — nothing landed; we did not manage to look.
 *
 * `unavailable` with an empty `results` is **not** "no matches". Substack's
 * search is a fuzzy feed that returns publications even for a nonsense query,
 * so a genuine live zero is vanishingly rare — rendering it as "nothing found"
 * tells the visitor something false.
 */
export type LiveSearchStatus = 'ok' | 'degraded' | 'unavailable';

export interface NewsletterSearchResponse {
  query: string;
  count: number;
  results: NewsletterSearchResult[];
  /** Optional: older service builds omit it, so treat a missing value as `ok`. */
  liveStatus?: LiveSearchStatus;
}

/** A catalog newsletter the user follows via discovery (search service). */
export interface CatalogSubscription {
  id: string;
  name: string;
  domain: string;
  category: string;
  signupUrl: string;
  /** What the user is paying (recorded from the payment portal), if anything. */
  priceCents?: number | null;
  period?: string | null;
}

/** Three-tier unsubscribe engine state machine (mirrors the Prisma UnsubState enum). */
export type UnsubState =
  | 'NONE'
  | 'PENDING'
  | 'EMAIL_SENT'
  | 'BROWSER_ATTEMPTED'
  | 'UNSUBSCRIBED'
  | 'MANUAL_REQUIRED';

export interface UnsubscribeCascadeResponse {
  subscriptionId: string;
  status: SubscriptionStatus;
  unsubState: UnsubState;
  /** Highest tier attempted: 1 = RFC 8058, 2 = mailto, 3 = headless browser (queued). */
  tier: 1 | 2 | 3;
  listUnsubscribeHttp: string | null;
}

export interface CreateClipInput {
  url: string;
  title: string;
  html: string;
  snippet?: string;
  author?: string;
  publishedAt?: string;
  readTimeSeconds?: number;
}

export interface CreateClipResponse {
  id: string;
  url: string;
  title: string;
  receivedAt: string;
}

export interface ExtensionAuthResponse {
  token: string;
  expiresAt: string;
  user: AuthUser;
}

export type SubscriptionStatus = 'ACTIVE' | 'PAUSED' | 'UNSUBSCRIBED';

export interface SubscriptionListItem {
  id: string;
  senderId: string;
  senderName: string;
  senderDomain: string;
  category: string | null;
  status: SubscriptionStatus;
  /**
   * How editions actually reach this row. `status` says whether it is running;
   * this says by what route. Both are needed to describe a subscription
   * honestly — see `DeliverySource`.
   */
  deliverySource: DeliverySource;
  /** True when the source was assumed by the backfill rather than observed. */
  deliverySourceInferred: boolean;
  /** The publisher's signup page, when known. Set on RSS rows only. */
  publisherSignupUrl: string | null;
  monthlyCostCents: number;
  issuesReceivedLast90Days: number;
  issuesReadLast90Days: number;
  issuesUnreadLast30Days: number;
  readRate: number | null;
  costPerReadCents: number | null;
  /**
   * Where the unsubscribe engine left this row.
   *
   * On the list, not just on the cascade response, because `MANUAL_REQUIRED`
   * can now be reached with nobody watching: the 48-hour tier-2 confirmation
   * sweep lands there when a publisher keeps sending, long after the reader
   * closed the dialog. Without this field that outcome is invisible and the
   * reader never learns the unsubscribe did not take.
   */
  unsubState: UnsubState;
  /**
   * The publisher's own unsubscribe page, when they advertised one. Paired with
   * `unsubState` so the list can offer a way to finish a stalled unsubscribe —
   * either the reader opens it, or they ask for a browser attempt.
   */
  listUnsubscribeHttp: string | null;
}

export interface MonthSpendPoint {
  monthIso: string;
  totalCents: number;
}

export interface SubscriptionsListResponse {
  totalMonthlyCostCents: number;
  paidCount: number;
  freeCount: number;
  monthlySpendHistory: MonthSpendPoint[];
  subscriptions: SubscriptionListItem[];
  categories: string[];
}

/** One end of the best/worst-value pair on the spend summary card. */
export interface SubscriptionSummaryValue {
  senderName: string;
  senderDomain: string;
  costPerReadCents: number;
}

/** Spend hero-card summary (Task 6.1). Money is in cents, like the list. */
export interface SubscriptionSummary {
  totalMonthlyCents: number;
  lastMonthTotalCents: number;
  paidCount: number;
  freeCount: number;
  bestValue: SubscriptionSummaryValue | null;
  worstValue: SubscriptionSummaryValue | null;
}

/** A paid, low-engagement sub worth cancelling (Task 6.2). */
export interface CancelCandidate {
  subscriptionId: string;
  senderId: string;
  senderName: string;
  monthlyPriceCents: number;
  /** Reads ÷ received over the last 30 days (0..1). */
  openRate: number;
  costPerReadCents: number | null;
  issuesReceivedLast30Days: number;
}

export interface CancelCandidatesResponse {
  candidates: CancelCandidate[];
}

/** Cumulative "Total saved by cancelling" stat (Task 6.3). */
export interface SavingsSummary {
  totalSavedCents: number;
  cancelCount: number;
}

/** Turn a discovery follow into a real inbox subscription + seed its feed. */
export interface MaterializeSubscriptionInput {
  newsletterId: string;
  name: string;
  domain: string;
  signupUrl?: string;
  category?: string | null;
  costCents?: number;
  feedUrl?: string;
}

export interface MaterializeSubscriptionResponse {
  senderId: string;
  subscriptionId: string;
  /** How many readable issues were pulled from the newsletter's feed. */
  issuesSeeded: number;
  /** The feed URL that actually parsed, or null when none of the candidates did. */
  feedUrl: string | null;
}

/** Lifecycle of a source catalogue entry. */
export type SourceStatus = 'ACTIVE' | 'UNVERIFIED' | 'BLOCKED';

/**
 * A publication in the source registry — what a Source Card renders. Keyed on
 * `domain`, the same key stacks and the discovery catalog use.
 */
export interface NewsletterSourceDto {
  id: string;
  domain: string;
  name: string;
  description: string | null;
  category: string | null;
  website: string | null;
  signupUrl: string | null;
  rssUrl: string | null;
  platform: string | null;
  apiAvailable: boolean;
  status: SourceStatus;
  senderId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Whether *you* follow it. Never reflects anyone else's state. */
  subscribed: boolean;
}

export interface SourcesListResponse {
  items: NewsletterSourceDto[];
  nextCursor: string | null;
}

export interface ListSourcesParams {
  q?: string;
  category?: string;
  cursor?: string;
  limit?: number;
  /** Drop publications you already follow, rather than badging them. */
  excludeSubscribed?: boolean;
}

/**
 * How far along setting a subscription up has got — orthogonal to whether it is
 * delivering (`SubscriptionStatus`) or being torn down (`UnsubState`).
 */
export type ProvisionState =
  | 'PENDING'
  | 'VERIFICATION_REQUIRED'
  | 'ACTIVE'
  | 'FAILED'
  | 'CANCELLED';

/**
 * The only subscription payload the source routes return.
 *
 * Note what is deliberately absent: any delivery address. The per-source ingest
 * alias is a server-side secret and is never sent to a client, its owner
 * included — keeping it off this type is the first line of that defence.
 */
export interface SourceSubscriptionStatus {
  subscriptionId: string;
  sourceId: string;
  sourceName: string;
  domain: string;
  provisionState: ProvisionState;
  /** Human-readable "why it's in this state", shown in the status modal. */
  detail: string | null;
  /** Where to finish signup. Only set when `provisionState` is VERIFICATION_REQUIRED. */
  verificationUrl: string | null;
  /**
   * How editions actually reach this subscription. `provisionState` says whether
   * it works; this says by what route, and the two are not the same question —
   * an ACTIVE subscription may be one the publisher has never heard of.
   */
  deliverySource: DeliverySource;
  /** True when the source was assumed by the backfill rather than observed. */
  deliverySourceInferred: boolean;
  /** Where to subscribe directly with the publisher. Only set for ACTIVE + RSS. */
  publisherSignupUrl: string | null;
  /**
   * **The caller's own** delivery address for this publication — what they type
   * into the publisher's signup form so editions arrive in Nevarro instead of
   * their personal inbox. Null when aliasing is off, minting failed, or the
   * subscription is cancelled.
   *
   * Only ever the caller's own; the server returns this type solely from
   * owner-scoped routes. It is not a credential — no read access anywhere is
   * granted by holding it — but it is the reader's inbound identity, so treat it
   * like an email address and never render it for a row you do not own.
   */
  ingestAddress: string | null;
  /**
   * Editions **this subscribe inserted** — 0 for every subscriber after the
   * first, because an edition is stored once per publication and shared. Never
   * read it as "how much is there to read"; that is `deliverableIssues`.
   */
  issuesSeeded: number;
  /** Editions this reader can open right now. What the copy should count. */
  deliverableIssues: number;
  /**
   * True when the feed backing this subscription carries summaries, not
   * articles — decided on the server from stored edition read-times, because
   * only the server sees body sizes. Null when there is nothing to judge.
   */
  feedDeliversExcerpts: boolean | null;
  /**
   * The route this publication is served by. Lets the UI say *why* a reader is
   * being asked to finish something — a paywall, a human check, or a gap in our
   * automation — instead of inferring one reason from `provisionState` and
   * telling everyone they need to tick a box.
   */
  serviceState: ServiceState;
  updatedAt: string;
}

/**
 * How editions reach a subscription.
 *
 * - `RSS` — we poll the publisher's public feed. Works, but the feed is often an
 *   excerpt of what the email carries, and the publisher does not know the user.
 * - `PUBLISHER` — the publisher's own signup confirmed us, so editions arrive as
 *   email: the full thing.
 * - `UNKNOWN` — nothing is being delivered, or the subscription predates the
 *   column. Not a third kind of working; the absence of an answer.
 */
export type DeliverySource = 'RSS' | 'PUBLISHER' | 'UNKNOWN';

/**
 * How a reader gets this publication at all — the route, not the outcome.
 *
 * Mirrors the `ServiceState` enum in the Prisma schema, which is where the
 * meanings are documented at length. Derived on the server by
 * `deriveServiceState`, which the schema calls the only place the answer is
 * decided; the client only reads it.
 *
 * Distinct from `provisionState`, and the two are easy to conflate.
 * `provisionState` says whether this reader's subscription works *right now*;
 * this says how it is *meant* to work. A row can be `FAILED` + `ASSISTED_PAID`
 * (nothing is broken — it costs money and only the reader can authorise that)
 * or `FAILED` + `NEEDS_RECIPE` (we genuinely cannot do it yet). Those deserve
 * different words, and telling them apart is the whole reason this crosses the
 * wire.
 *
 * `NEEDS_RECIPE` is the only value with no route for the reader — see
 * `hasPathForReader` on the server.
 */
export type ServiceState =
  | 'SERVED_BY_FEED'
  | 'SERVED_BY_SIGNUP'
  | 'NEEDS_RECIPE'
  | 'ASSISTED'
  | 'ASSISTED_PAID'
  /** Legacy; migrated to `ASSISTED`. Nothing writes it any more. */
  | 'MANUAL';

/** Extra catalog facts a client may know that the registry doesn't yet. */
export interface SubscribeToSourceInput {
  description?: string;
  category?: string;
  website?: string;
  signupUrl?: string;
  rssUrl?: string;
  platform?: string;
  costCents?: number;
}

/**
 * Body for `POST /subscriptions/subscribe` — the one provisioned subscribe.
 *
 * Two shapes because clients know a publication two ways: discovery surfaces
 * hold catalog metadata, the recommendations grid holds only a `senderId` for a
 * sender that already exists. Both converge server-side.
 *
 * `period` travels with `costCents`. Node stores no billing cycle; it is
 * forwarded to the search service's cost tracker, and sending one without the
 * other records half a plan.
 */
export type SubscribeInput =
  | { senderId: string; costCents?: number; period?: string; paid?: boolean }
  | {
      newsletterId: string;
      name: string;
      domain: string;
      signupUrl?: string;
      category?: string | null;
      costCents?: number;
      period?: string;
      /**
       * The publication charges money — distinct from `costCents`, which is a
       * price *this reader picked*. A publication is paid whether or not anyone
       * chose a plan, and only the search catalog knows it, so the client has to
       * say. A first-ever subscribe creates the `NewsletterSource` row, which
       * means there is nothing for an offline backfill to have marked: get this
       * wrong and the worker launches a browser at a paywall.
       */
      paid?: boolean;
      feedUrl?: string;
    };

/**
 * One edition, reduced to what a busy reader needs to know.
 *
 * Every field is plain text and is rendered as a React text node — no insight
 * field is ever passed to `dangerouslySetInnerHTML`.
 */
export interface IntelligenceItem {
  issueId: string;
  headline: string;
  summary: string;
  keyPoints: string[];
  entities: string[];
  actionItems: string[];
  category: string | null;
  /** 0–10. Anchored server-side so most editions land at 3–5. */
  importanceScore: number;
  subject: string;
  senderName: string;
  senderDomain: string;
  receivedAt: string;
  readTimeSeconds: number | null;
}

/**
 * One story: the edition leading it, plus any others covering the same thing.
 *
 * `senderCount` counts distinct newsletter domains rather than sender rows —
 * one publication can own several — so "covered by N newsletters" is only
 * claimed when N genuinely exceeds one.
 */
export interface IntelligenceStory {
  lead: IntelligenceItem;
  /** Other editions on the same story, most important first. Usually empty. */
  alsoIn: IntelligenceItem[];
  senderCount: number;
}

export interface IntelligenceFeedResponse {
  /**
   * Grouped view — what the UI renders. Optional because web and api deploy
   * separately: a newer bundle can briefly meet an older API, and falling back
   * to `items` there is better than an empty feed.
   */
  stories?: IntelligenceStory[];
  items: IntelligenceItem[];
  /** False when the pipeline is switched off — the UI shows a first-run state. */
  configured: boolean;
  /**
   * Rolling window the feed covers, in hours. The empty state names it so a
   * quiet day reads as a quiet day rather than a broken surface.
   */
  windowHours: number;
}

export interface ListIntelligenceParams {
  limit?: number;
  minImportance?: number;
  since?: string;
}

/** Result of one-click subscribing to an existing sender (POST /subscriptions). */
export interface SubscribeToSenderResponse {
  /** The created (or reactivated) subscription's id. */
  id: string;
}

/** How widely a Stack can be seen. Only PRIVATE is set from the UI today. */
export type StackVisibility = 'PRIVATE' | 'UNLISTED' | 'PUBLIC';

/** One newsletter inside a Stack. Keyed by `domain`; `senderId` is present when
 *  a real sender is already known (so "Subscribe to all" can one-click it). */
/** NEWSLETTER = the publication. EDITION = one pinned read from it. */
export type StackItemKind = 'NEWSLETTER' | 'EDITION';

export interface StackItem {
  id: string;
  kind: StackItemKind;
  domain: string;
  name: string;
  description: string | null;
  signupUrl: string | null;
  platform: string | null;
  category: string | null;
  senderId: string | null;
  /** The pinned edition, for EDITION rows. Owner-facing only. */
  issueId: string | null;
  /** The edition's subject. Denormalized so a shared stack still reads. */
  title: string | null;
  /** The publisher's canonical URL for the edition, when it has one. */
  url: string | null;
  note: string | null;
  position: number;
}

/** A Stack as it appears in the grid (no full item list). `previewDomains` are
 *  the first few item domains for the stacked-favicon card. */
export interface StackSummary {
  id: string;
  title: string;
  description: string | null;
  coverEmoji: string | null;
  visibility: StackVisibility;
  token: string;
  itemCount: number;
  updatedAt: string;
  previewDomains: string[];
}

/** A Stack with its full, ordered item list (detail view). */
export interface StackDetail {
  id: string;
  title: string;
  description: string | null;
  coverEmoji: string | null;
  visibility: StackVisibility;
  token: string;
  itemCount: number;
  updatedAt: string;
  items: StackItem[];
}

export interface StacksListResponse {
  stacks: StackSummary[];
}

export interface CreateStackInput {
  title: string;
  description?: string | null;
  coverEmoji?: string | null;
}

export interface UpdateStackInput {
  title?: string;
  description?: string | null;
  coverEmoji?: string | null;
  visibility?: StackVisibility;
}

/** One newsletter as shown on a public shared-stack page (no internal ids). */
export interface PublicStackItem {
  kind: StackItemKind;
  domain: string;
  name: string;
  description: string | null;
  signupUrl: string | null;
  category: string | null;
  /** The edition's subject, for EDITION rows. */
  title: string | null;
  /** The publisher's own URL for the edition. Never a link into our stored
   *  copy — a public viewer has no subscription, and that is what authorizes a
   *  read. There is deliberately no `issueId` on this type. */
  url: string | null;
  note: string | null;
}

/** Public identity of whoever curated a stack. */
export interface StackCurator {
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

/** A shared stack as seen by anyone with the link. */
export interface PublicStack {
  title: string;
  description: string | null;
  coverEmoji: string | null;
  itemCount: number;
  viewCount: number;
  curator: StackCurator;
  items: PublicStackItem[];
}

/** A stack in the community Explore grid or the "Saved" shelf. */
export interface CommunityStack {
  id: string;
  token: string;
  title: string;
  description: string | null;
  coverEmoji: string | null;
  itemCount: number;
  saveCount: number;
  viewCount: number;
  previewDomains: string[];
  curator: StackCurator;
  saved: boolean;
}

export interface CommunityStacksResponse {
  stacks: CommunityStack[];
}

export interface ExploreStacksParams {
  category?: string;
  limit?: number;
}

export interface SaveStackResult {
  saved: boolean;
  saveCount: number;
}

/** Add a newsletter to a stack. `domain` + `name` are required; the rest are
 *  denormalized display fields the caller already has from a discovery card or
 *  a subscribed sender. */
export interface AddStackItemInput {
  domain: string;
  name: string;
  description?: string | null;
  signupUrl?: string | null;
  platform?: string | null;
  category?: string | null;
  senderId?: string | null;
  note?: string | null;
  /**
   * Pin one edition rather than the publication. Only the id is sent — the
   * server reads the subject and URL off the issue itself, and authorizes the
   * id against your subscription, so this is a request and not a grant.
   */
  issueId?: string | null;
}

/** Result of subscribing to every newsletter in a stack. */
export interface SubscribeStackResult {
  subscribed: number;
  total: number;
}

export interface StatsSpendOverview {
  totalMonthlyCostCents: number;
  paidMonthlyCostCents: number;
  paidCount: number;
  freeCount: number;
  breakdown: Array<{ senderId: string; senderName: string; monthlyCostCents: number }>;
}

export interface StatsReadingHabits {
  issuesReadThisMonth: number;
  averageReadTimeSeconds: number | null;
  longestStreakDays: number;
  currentStreakDays: number;
}

export interface StatsTopSender {
  senderId: string;
  senderName: string;
  fromEmail: string;
  totalReadingSeconds: number;
  issuesRead: number;
  sparkline: number[];
}

export interface StatsResponse {
  spend: StatsSpendOverview;
  reading: StatsReadingHabits;
  topSenders: StatsTopSender[];
  hasAnyData: boolean;
}

export type StatsRange = '7d' | '30d' | '90d' | '12mo';

export interface DigestPreference {
  enabled: boolean;
  sendHour: number;
  sendMinute: number;
  timezone: string;
  daysOfWeek: number[];
  topFiveOnly: boolean;
  includeReadingTime: boolean;
  includeRecommendations: boolean;
  nextSendAt: string | null;
  /** The weekly saved-issues email — a separate send that reuses this row's
   *  `sendHour`/`sendMinute`/`timezone` but keeps its own on/off and weekday. */
  savedWeeklyEnabled: boolean;
  /** 0 = Sunday, matching `daysOfWeek`. */
  savedWeeklyDay: number;
  savedWeeklyNextSendAt: string | null;
  /**
   * How the *daily* digest picks its moment. `WHEN_READY` fires as soon as the
   * day's expected editions have arrived, or at the deadline below, whichever
   * comes first.
   *
   * The deadline has its own fields rather than reusing
   * `sendHour`/`sendMinute`, because those two are also the weekly
   * saved-issues email's clock — writing a deadline into them would move that
   * email too.
   */
  dailyMode: 'FIXED' | 'WHEN_READY';
  dailyDeadlineHour: number;
  dailyDeadlineMinute: number;
}

export type DigestPreferencePatch = Partial<
  Pick<
    DigestPreference,
    | 'enabled'
    | 'sendHour'
    | 'sendMinute'
    | 'timezone'
    | 'daysOfWeek'
    | 'topFiveOnly'
    | 'includeReadingTime'
    | 'includeRecommendations'
    | 'savedWeeklyEnabled'
    | 'savedWeeklyDay'
    | 'dailyMode'
    | 'dailyDeadlineHour'
    | 'dailyDeadlineMinute'
  >
>;

export interface DigestPreview {
  html: string;
  text: string;
  props: {
    digestDate: string;
    unreadCount: number;
    issueCount: number;
    recommendationCount: number;
  };
}

/** Rendered preview of the weekly saved-issues email. */
export interface SavedDigestPreview {
  html: string;
  text: string;
  props: {
    /** "Aug 23 – Aug 30" — the seven days the email covers. */
    windowLabel: string;
    issueCount: number;
    totalReadSeconds: number;
  };
}

/** The stack pinned to the top of Home, or null when nothing is pinned. */
export interface PinnedStackResponse {
  stack: StackSummary | null;
}

export interface ReadingHeatmapResponse {
  range: StatsRange;
  cells: number[][];
  totalReadingSeconds: number;
  hottest: { dayOfWeek: number; hour: number; seconds: number } | null;
  uniqueDaysWithReading: number;
}
