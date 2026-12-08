/**
 * The route table, split out of `router.tsx` so it can be imported from Node.
 *
 * `createBrowserRouter` reads `document.defaultView` synchronously at module
 * scope, so anything importing `router.tsx` outside a browser throws before a
 * single line of its own runs. Keeping the table here lets the build-time
 * checks read the real routes instead of a hand-maintained copy that drifts —
 * `tests/caddy-spa-fallback.test.ts` imports this to prove every client-only
 * route still has a fallback in the Caddyfile.
 */
import { Navigate, type RouteObject } from 'react-router-dom';
import { type ReactElement } from 'react';
import { LoginPage } from './pages/Login';
import { SignupPage } from './pages/Signup';
import { ForgotPasswordPage } from './pages/ForgotPassword';
import { ResetPasswordPage } from './pages/ResetPassword';
import { HomePage } from './pages/Home';
import { LandingPage } from './pages/marketing/Landing';
import { WaitlistPage } from './pages/marketing/Waitlist';
import { PricingPage } from './pages/marketing/Pricing';
import { QuizPage } from './pages/marketing/Quiz';
import { PrivacyPage } from './pages/marketing/Privacy';
import { TermsPage } from './pages/marketing/Terms';
import { DevInboxFixturesPage } from './pages/DevInboxFixtures';
import { DevIntelligenceFixturesPage } from './pages/DevIntelligenceFixtures';
import { DevHomeFixturesPage } from './pages/DevHomeFixtures';
import { DevReaderFixturesPage } from './pages/DevReaderFixtures';
import { InboxRoute } from './pages/Inbox';
import { HomeReadingPage } from './pages/HomeReading';
import { IssuePage } from './pages/IssuePage';
import { NotFoundPage } from './pages/NotFound';
import { DirectoryIndexPage, CategoryPage } from './pages/directory/DirectoryPages';
import { PublicationPage } from './pages/directory/PublicationPage';
import { PublisherRequestPage } from './pages/directory/PublisherRequestPage';
import { CollectionPage } from './pages/directory/CollectionPage';
import { ComparePage } from './pages/compare/ComparePage';
import { OnboardingPage } from './pages/Onboarding';
import { RecommendationsPage } from './pages/Recommendations';
import { CreatorPage } from './pages/CreatorPage';
import { SettingsIndexPage } from './pages/Settings/Index';
import { DigestSettingsPage } from './pages/Settings/Digest';
import { ShareViewPage } from './pages/ShareView';
import { StackViewPage } from './pages/StackView';
import { StatsPage } from './pages/Stats';
import { StatsAdvancedPage } from './pages/StatsAdvanced';
import { SubscriptionsPage } from './pages/Subscriptions';
import { StackDetailPage } from './pages/StackDetail';
import { AdminEditorialPage } from './pages/AdminEditorial';
import { AdminFeedbackPage } from './pages/AdminFeedback';
import { AdminNewsletterRequestsPage } from './pages/AdminNewsletterRequests';
import { AdminSendersPage } from './pages/AdminSenders';
import { DevComponentsPage } from './pages/DevComponents';
import { DevEntityFixturesPage } from './pages/DevEntityFixtures';
import { DevAskFixturesPage } from './pages/DevAskFixtures';
import { DevStacksFixturesPage } from './pages/DevStacksFixtures';
import { DevStackReviewFixturesPage } from './pages/DevStackReviewFixtures';
import { DevSecurityCheckPage } from './pages/DevSecurityCheck';
import { PageBoundary } from './components/PageBoundary';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AdminRoute } from './components/AdminRoute';

/**
 * Wrap every route element in a PageBoundary so a runtime crash on
 * any single page never reaches a white screen — the user sees the
 * branded ErrorState fallback with a Reload button instead. Keep
 * the boundary inside ProtectedRoute / AdminRoute wrappers so auth
 * gates still run before the page mounts.
 */
function withBoundary(element: ReactElement): ReactElement {
  return <PageBoundary>{element}</PageBoundary>;
}

export const routes: RouteObject[] = [
  { path: '/login', element: withBoundary(<LoginPage />) },
  { path: '/signup', element: withBoundary(<SignupPage />) },
  { path: '/forgot-password', element: withBoundary(<ForgotPasswordPage />) },
  { path: '/reset-password', element: withBoundary(<ResetPasswordPage />) },
  {
    path: '/inbox',
    element: withBoundary(
      <ProtectedRoute>
        <InboxRoute />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/home',
    element: withBoundary(
      <ProtectedRoute>
        <HomeReadingPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/issue/:id',
    element: withBoundary(
      <ProtectedRoute>
        <IssuePage />
      </ProtectedRoute>,
    ),
  },
  { path: '/s/:token', element: withBoundary(<ShareViewPage />) },
  { path: '/stack/:token', element: withBoundary(<StackViewPage />) },
  // A creator's page. Authed and client-only: its data is a live SEARCH_BASE
  // fetch behind `require_session`, and the pre-renderer throws on any network
  // call during render — so this cannot join the pre-rendered directory routes
  // below and needs a `@spa` entry in the Caddyfile instead.
  {
    path: '/creator/:id',
    element: withBoundary(
      <ProtectedRoute>
        <CreatorPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/recommendations',
    element: withBoundary(
      <ProtectedRoute>
        <RecommendationsPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/stats',
    element: withBoundary(
      <ProtectedRoute>
        <StatsPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/stats/advanced',
    element: withBoundary(
      <ProtectedRoute>
        <StatsAdvancedPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/subscriptions',
    element: withBoundary(
      <ProtectedRoute>
        <SubscriptionsPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/stacks/:id',
    element: withBoundary(
      <ProtectedRoute>
        <StackDetailPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/settings',
    element: withBoundary(
      <ProtectedRoute>
        <SettingsIndexPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/settings/digest',
    element: withBoundary(
      <ProtectedRoute>
        <DigestSettingsPage />
      </ProtectedRoute>,
    ),
  },
  {
    path: '/admin/editorial',
    element: withBoundary(
      <AdminRoute>
        <AdminEditorialPage />
      </AdminRoute>,
    ),
  },
  {
    path: '/admin/feedback',
    element: withBoundary(
      <AdminRoute>
        <AdminFeedbackPage />
      </AdminRoute>,
    ),
  },
  {
    path: '/admin/newsletter-requests',
    element: withBoundary(
      <AdminRoute>
        <AdminNewsletterRequestsPage />
      </AdminRoute>,
    ),
  },
  {
    path: '/admin/senders',
    element: withBoundary(
      <AdminRoute>
        <AdminSendersPage />
      </AdminRoute>,
    ),
  },
  // Fixture routes are development-only. Registered unconditionally they ship
  // in the production bundle and are publicly reachable — the pages and their
  // fixture data are dead weight for every real visitor, and `/dev/components`
  // is an internal brand gallery nobody outside the team should be served.
  //
  // `import.meta.env.DEV` is a static false in a production build, so this also
  // lets the bundler drop the imports entirely. The visual suite drives these
  // against `vite dev`, where DEV is true, and Lighthouse (the only thing that
  // runs against a production preview) never visits them.
  ...(import.meta.env.DEV
    ? [
        { path: '/dev/components', element: withBoundary(<DevComponentsPage />) },
        { path: '/dev/inbox-fixtures', element: withBoundary(<DevInboxFixturesPage />) },
        { path: '/dev/home-fixtures', element: withBoundary(<DevHomeFixturesPage />) },
        {
          path: '/dev/intelligence-fixtures',
          element: withBoundary(<DevIntelligenceFixturesPage />),
        },
        { path: '/dev/reader-fixtures', element: withBoundary(<DevReaderFixturesPage />) },
        { path: '/dev/entity-fixtures', element: withBoundary(<DevEntityFixturesPage />) },
        { path: '/dev/ask-fixtures', element: withBoundary(<DevAskFixturesPage />) },
        { path: '/dev/stacks-fixtures', element: withBoundary(<DevStacksFixturesPage />) },
        {
          path: '/dev/stack-review-fixtures',
          element: withBoundary(<DevStackReviewFixturesPage />),
        },
        { path: '/dev/security-check', element: withBoundary(<DevSecurityCheckPage />) },
      ]
    : []),
  {
    path: '/onboarding',
    element: withBoundary(
      <ProtectedRoute>
        <OnboardingPage />
      </ProtectedRoute>,
    ),
  },
  // The newsletter directory. Public, pre-rendered, and the only routes here
  // whose set is derived from data rather than written out — see
  // lib/directory.ts for the URL shapes and why `page` is a static segment.
  { path: '/newsletters', element: withBoundary(<DirectoryIndexPage />) },
  { path: '/newsletters/page/:page', element: withBoundary(<DirectoryIndexPage />) },
  { path: '/newsletters/:category', element: withBoundary(<CategoryPage />) },
  { path: '/newsletters/:category/page/:page', element: withBoundary(<CategoryPage />) },
  { path: '/newsletter/:slug', element: withBoundary(<PublicationPage />) },
  // Curated "best of" lists. No year in the slug — see collections.ts.
  { path: '/best/:slug', element: withBoundary(<CollectionPage />) },
  // Competitor comparisons. Every claim is verified against the competitor's
  // live site and the date is on the page — see pages/compare/comparisons.ts.
  { path: '/compare/:slug', element: withBoundary(<ComparePage />) },
  // The publisher opt-out. Client-only and never pre-rendered: it is a form
  // whose useful state lives in a query parameter, so pre-rendering it would
  // offer search engines 237 near-identical URLs.
  { path: '/publishers/request', element: withBoundary(<PublisherRequestPage />) },
  { path: '/pricing', element: withBoundary(<PricingPage />) },
  { path: '/privacy', element: withBoundary(<PrivacyPage />) },
  { path: '/terms', element: withBoundary(<TermsPage />) },
  { path: '/landing', element: withBoundary(<LandingPage />) },
  { path: '/waitlist', element: withBoundary(<WaitlistPage />) },
  { path: '/quiz', element: withBoundary(<QuizPage />) },
  // The pre-reading-Home dashboard is retired: Newsletters & spend inside the
  // Home shell owns that surface now, so old bookmarks land on the new UI.
  { path: '/dashboard', element: <Navigate to="/home" replace /> },
  { path: '/', element: withBoundary(<HomePage />) },
  { path: '*', element: withBoundary(<NotFoundPage />) },
];
