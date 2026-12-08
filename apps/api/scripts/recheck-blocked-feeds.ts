/**
 * Re-check the `BLOCKED_403` feeds **using the client production actually uses**.
 *
 * Why this exists in Node rather than beside the other probes in Python: an
 * earlier pass measured these same URLs with `python3 urllib` and recovered 4 of
 * 15. Re-fetching the identical URLs, with the identical `User-Agent`, from
 * `node`'s `fetch` minutes later returned a Cloudflare "Just a moment..."
 * interstitial for 3 of those 4.
 *
 * The variable was never the agent string — it is the client's TLS/HTTP
 * fingerprint, which Cloudflare bot management scores and `urllib` and `undici`
 * present differently. `newsletter-seed-service.ts` `guardedGet` fetches feeds
 * with `fetch`, so a recovery only counts if `fetch` can see it. A Python
 * measurement of a Node code path is a measurement of nothing.
 *
 * Run:  pnpm --filter @nevarro/api exec tsx scripts/recheck-blocked-feeds.ts
 */

import { readFileSync, writeFileSync } from 'node:fs';

const HONEST_UA = 'NevarroFeed/1.0 (+https://nevarroapp.com)';
const DELAY_MS = 4000;
const TIMEOUT_MS = 15000;

const BACKFILL = new URL('../prisma/data/capability-backfill-2026-08-31.json', import.meta.url);
const OUT = new URL(
  '../../../services/search/data/blocked_feed_recheck_node.json',
  import.meta.url,
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Transcribed from `newsletter-feed.ts` `altHost`. */
function altHost(host: string): string | null {
  if (host.startsWith('www.')) return null;
  return host.split('.').length === 2 ? `www.${host}` : null;
}

/** Transcribed from `newsletter-feed.ts` `deriveFeedUrls`. Order is load-bearing. */
function deriveFeedUrls(domain: string, explicit?: string | null): string[] {
  const urls: string[] = [];
  if (explicit) urls.push(explicit);
  const host = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (host) {
    urls.push(`https://${host}/feed`, `https://${host}/rss`, `https://${host}/feed.xml`);
    const alt = altHost(host);
    if (alt) urls.push(`https://${alt}/feed`, `https://${alt}/rss`);
  }
  return [...new Set(urls)];
}

type Fetched = { status: number | null; body: string; error?: string };

async function get(url: string, ua: string | null): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
    };
    if (ua) headers['User-Agent'] = ua;
    const res = await fetch(url, { headers, signal: controller.signal, redirect: 'follow' });
    return { status: res.status, body: (await res.text()).slice(0, 200_000) };
  } catch (err) {
    return { status: null, body: '', error: (err as Error).name };
  } finally {
    clearTimeout(timer);
  }
}

function looksLikeFeed(body: string): boolean {
  const head = body.slice(0, 3000).trimStart().toLowerCase();
  return head.startsWith('<?xml') || head.includes('<rss') || head.includes('<feed');
}

/** A Cloudflare managed challenge is a 403 with a very specific shell. */
function isChallenge(body: string): boolean {
  return /just a moment|cf-browser-verification|challenge-platform/i.test(body.slice(0, 4000));
}

/** Repo threshold: median readTimeSeconds of the 8 most recent, THIN below 90s. */
const WPM = 240;
function medianReadSeconds(xml: string): { items: number; median: number } {
  const blocks = [...xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)]
    .map((m) => m[0])
    .slice(0, 8);
  const secs = blocks
    .map((b) => {
      const m =
        b.match(/<content:encoded[^>]*>([\s\S]*?)<\/content:encoded>/i) ??
        b.match(/<content[^>]*>([\s\S]*?)<\/content>/i) ??
        b.match(/<description[^>]*>([\s\S]*?)<\/description>/i) ??
        b.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
      const text = m
        ? m[1]
            .replace(/<[^>]+>/g, ' ')
            .replace(/&[a-z#0-9]+;/gi, ' ')
            .trim()
        : '';
      const words = text.split(/\s+/).filter(Boolean).length;
      return Math.max(30, Math.round((words / WPM) * 60));
    })
    .sort((a, b) => a - b);
  return { items: blocks.length, median: secs.length ? secs[Math.floor(secs.length / 2)] : 0 };
}

async function main() {
  const bf = JSON.parse(readFileSync(BACKFILL, 'utf8')) as {
    rows: { domain: string; feedFailureReason?: string | null }[];
  };
  const blocked = bf.rows.filter((r) => r.feedFailureReason === 'BLOCKED_403');
  console.log(
    `Re-checking ${blocked.length} BLOCKED_403 rows with node fetch (the production client)\n`,
  );

  const rows = [];
  for (const [i, r] of blocked.entries()) {
    const candidates = deriveFeedUrls(r.domain);
    const tried = [];
    let recovered: { url: string; median: number; items: number } | null = null;

    for (const url of candidates) {
      await sleep(DELAY_MS);
      const anon = await get(url, null);
      await sleep(DELAY_MS);
      const honest = await get(url, HONEST_UA);
      const rec = {
        url,
        anonStatus: anon.status,
        honestStatus: honest.status,
        honestIsFeed: looksLikeFeed(honest.body),
        honestIsChallenge: isChallenge(honest.body),
        differs: anon.status !== honest.status,
      };
      tried.push(rec);
      if (rec.honestIsFeed) {
        const { items, median } = medianReadSeconds(honest.body);
        recovered = { url, median, items };
        break;
      }
    }

    const verdict = recovered
      ? recovered.median >= 90
        ? 'RECOVERED_FULL'
        : 'RECOVERED_THIN'
      : tried.some((t) => t.honestIsChallenge)
        ? 'BOT_CHALLENGE'
        : tried.some((t) => t.honestStatus === 403)
          ? 'STILL_403'
          : 'NO_FEED';

    rows.push({ domain: r.domain, verdict, recovered, tried });
    console.log(
      `  [${i + 1}/${blocked.length}] ${r.domain.padEnd(42)} ${verdict}` +
        (recovered ? `  items=${recovered.items} medianReadSec=${recovered.median}` : ''),
    );
  }

  writeFileSync(
    OUT,
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        client: 'node undici fetch — the client newsletter-seed-service.ts guardedGet uses',
        honestUserAgent: HONEST_UA,
        note: 'A parallel python3 urllib run of the identical URLs recovered more feeds. That difference is the client TLS/HTTP fingerprint, not the agent string, and python is not what production runs.',
        rows,
      },
      null,
      2,
    ) + '\n',
  );

  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
  console.log('\nSummary (production client):');
  for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(18)} ${v}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
