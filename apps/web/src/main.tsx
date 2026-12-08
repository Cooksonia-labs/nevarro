// MUST be first: sets Zod's `jitless` before any schema is constructed.
// See lib/zod-config.ts — later placement silently stops working.
import './lib/zod-config';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { createWebApiClient } from './lib/api';
import { ToastProvider } from './lib/toast';
import { TTSProvider } from './lib/reader/tts-context';
import { TTSMiniPlayer } from './components/issue/TTSMiniPlayer';
import { OfflineBanner } from './components/OfflineBanner';
import { FaviconPulse } from './components/delight/FaviconPulse';
import { BrandEgg } from './components/delight/BrandEgg';
import { SnakeGame } from './components/delight/SnakeGame';
import { PixelEgg } from './components/delight/PixelEgg';
import { SecurityCheckProvider } from './lib/security/security-check';
import { LanguageProvider } from './lib/i18n/language';
import { SecurityCheckGate } from './components/security/SecurityCheckGate';
import { AskProvider } from './components/ask/ask-context';
import { AskDock } from './components/ask/AskDock';
import { PageBoundary } from './components/PageBoundary';
import { getRouter } from './router';
import { migrateAllStorageNamespaces } from './lib/storage-namespace';
import { initAnalytics } from './lib/analytics';
import { initTheme } from './lib/theme';
import { captureUtm } from './lib/utm';
import { captureRef } from './lib/referral';
import { captureLanding } from './lib/attribution';
import './index.css';

// Rename `nevarro:*` client storage to `nevarro:*` — once, for readers who have
// been here before.
//
// FIRST, and that ordering is load-bearing rather than tidiness. `initTheme()`
// on the next line *reads* the theme key at module scope, and `captureRef()` /
// `captureLanding()` below write theirs. Sweep after any of them and this is
// the one load on which a returning reader's pinned theme, language, reader
// prefs and shortcuts all look unset — which presents as the app resetting
// itself, exactly once, for everyone, on deploy.
migrateAllStorageNamespaces();
// Opt-in: a no-op unless this build was given VITE_POSTHOG_KEY.
initAnalytics();

// Apply the theme and start tracking the OS preference before the app renders,
// so it's correct from first paint and follows the computer in `system` mode.
initTheme();

// Snapshot any UTM attribution off the landing URL before the router can strip
// the query string, so a later signup/waitlist submission can report it.
captureUtm();

// Same for a referral code (`?ref=<code>`), so a signup a few clicks later
// still credits the referrer.
captureRef();

// And where the visit started: the landing path (query string dropped, share
// tokens redacted) and the referrer's host. Same module-scope timing and the
// same reason — the router rewrites the URL, and `document.referrer` is only
// meaningful on the first document of the visit.
captureLanding();

const queryClient = createQueryClient();
const apiClient = createWebApiClient(queryClient);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={apiClient}>
          <AuthProvider>
            <SecurityCheckProvider>
              <ToastProvider>
                <TTSProvider>
                  <AskProvider>
                    {/*
                      These render beside the router, not inside it, so they
                      outlive navigation — and so they sit above every
                      route-level `PageBoundary`. A throw in any one of them
                      would unmount the whole app, which is how the listen
                      mini-player used to white-screen the reader. `fallback`
                      is null because ambient chrome should fail quietly: the
                      user loses the widget, not the page.
                    */}
                    <PageBoundary fallback={null}>
                      <OfflineBanner />
                      <FaviconPulse />
                      <BrandEgg />
                      <SnakeGame />
                      <PixelEgg />
                    </PageBoundary>
                    <RouterProvider router={getRouter()} />
                    <PageBoundary fallback={null}>
                      <TTSMiniPlayer />
                      <SecurityCheckGate />
                      <AskDock />
                    </PageBoundary>
                  </AskProvider>
                </TTSProvider>
              </ToastProvider>
            </SecurityCheckProvider>
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    </LanguageProvider>
  </StrictMode>,
);
