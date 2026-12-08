import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  chooseSenderBinding,
  type BindingCandidate,
} from '../src/services/email/sender-binding.js';

/**
 * Can every publication in the catalog be attributed to the right subscription?
 *
 * The per-case tests in `sender-binding.test.ts` prove each rule. This asks the
 * question the rules exist to answer, across the whole catalog at once, for the
 * worst reader: one who subscribes to **everything**. Ambiguity grows with the
 * number of subscriptions a reader holds on a shared sending domain, so a
 * reader with all 237 is the hardest case there is.
 *
 * ## Why this file exists
 *
 * Morning Brew was fixed and the chain declared working. It was not: measured
 * against the real production rows, 18 of 21 tapped subscriptions could be
 * attributed and **three could not** — every Substack publication held by a
 * reader who had more than one. Substack is 14 of the 237 entries here, so that
 * was a large, permanent hole that no single-publication test could see.
 *
 * A count over the catalog would have shown it on day one. That is the whole
 * point of this file: it fails when a *class* of publication stops working,
 * not when one does.
 *
 * ## Where the sending shapes come from
 *
 * Measured, never guessed. Two shapes exist in the fixtures and in production:
 *
 *   own-domain      `crew@morningbrew.com`         (production raw_inbound_emails)
 *                   `noreply@bitsaboutmoney.com`   (production)
 *                   `support@platformer.news`      (production)
 *   shared-platform `stratechery@substack.com` + `List-ID: <stratechery.substack.com>`
 *                   (tests/fixtures/eml/substack-newsletter.eml)
 *
 * A publication whose catalogued domain is a subdomain of a platform gets the
 * shared-platform shape; everything else sends from its own domain. Both are
 * exercised, so neither path can rot unnoticed.
 */

interface CatalogEntry {
  domain?: string;
  name?: string;
}

const CATALOG_PATH = fileURLToPath(
  new URL('../../../services/search/data/seed_newsletters.json', import.meta.url),
);

function loadCatalog(): CatalogEntry[] {
  const parsed = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as
    | CatalogEntry[]
    | { newsletters?: CatalogEntry[]; items?: CatalogEntry[] };
  const entries = Array.isArray(parsed) ? parsed : (parsed.newsletters ?? parsed.items ?? []);
  return entries.filter((e): e is CatalogEntry & { domain: string } => Boolean(e.domain));
}

/** Last two labels — the same reduction `registrableDomain` performs. */
function registrable(host: string): string {
  const labels = host.split('.');
  return labels.length <= 2 ? host : labels.slice(-2).join('.');
}

function candidateFor(entry: CatalogEntry & { domain: string }, index: number): BindingCandidate {
  return {
    id: `sub_${index}`,
    userId: 'reader',
    senderId: `sender_${index}`,
    sourceId: `source_${index}`,
    subscribeState: 'VERIFYING',
    status: 'ACTIVE',
    provisionState: 'PENDING',
    ingestAddress: `u-reader+${index}@in.nevarroapp.com`,
    priorBoundHosts: [],
    source: { domain: entry.domain.toLowerCase(), platform: null },
    sender: { domain: entry.domain.toLowerCase() },
  };
}

/**
 * How this publication reaches a reader: from its own domain, or from a shared
 * platform with a `List-ID` naming it.
 */
function sendingShape(domain: string): { fromHost: string; listId: string | null } {
  const reg = registrable(domain);
  const onSharedPlatform = domain !== reg;
  return onSharedPlatform
    ? { fromHost: reg, listId: `Publication <${domain}>` }
    : { fromHost: domain, listId: null };
}

describe('binding universality across the whole catalog', () => {
  const catalog = loadCatalog() as Array<CatalogEntry & { domain: string }>;
  const candidates = catalog.map((entry, i) => candidateFor(entry, i));

  it('has a catalog to test against', () => {
    // A silently empty catalog would make every assertion below vacuous.
    expect(catalog.length).toBeGreaterThan(200);
  });

  it('attributes every publication to its own subscription', () => {
    const wrong: string[] = [];
    catalog.forEach((entry, i) => {
      const { fromHost, listId } = sendingShape(entry.domain.toLowerCase());
      const verdict = chooseSenderBinding(`news@${fromHost}`, candidates, listId);
      if (!verdict.bound) {
        wrong.push(`${entry.domain}: refused (${verdict.reason})`);
      } else if (verdict.subscription.id !== `sub_${i}`) {
        wrong.push(`${entry.domain}: bound to the wrong row (${verdict.subscription.id})`);
      }
    });

    // Named, not counted: a percentage hides which class broke, and the class
    // is the thing worth knowing.
    expect(wrong).toEqual([]);
  });

  it('covers both sending shapes, so neither path can rot unnoticed', () => {
    const shapes = catalog.map((e) => sendingShape(e.domain.toLowerCase()));
    expect(shapes.filter((s) => s.listId === null).length).toBeGreaterThan(100);
    expect(shapes.filter((s) => s.listId !== null).length).toBeGreaterThan(5);
  });

  it('the shared-platform publications really do collide on their From: domain', () => {
    // The premise of the List-ID rule. If this ever stops being true the rule is
    // dead weight rather than load-bearing, and this test says so.
    const shared = catalog.map((e) => e.domain.toLowerCase()).filter((d) => d !== registrable(d));
    const byRegistrable = new Map<string, number>();
    for (const d of shared) {
      byRegistrable.set(registrable(d), (byRegistrable.get(registrable(d)) ?? 0) + 1);
    }
    const colliding = [...byRegistrable.values()].filter((n) => n > 1);
    expect(colliding.length).toBeGreaterThan(0);
    expect(Math.max(...colliding)).toBeGreaterThan(5);
  });

  it('refuses a shared-platform delivery that carries no List-ID', () => {
    // Not a regression — the honest answer. Nothing in the message says which
    // publication it is, and a wrong bind files one under another.
    const shared = catalog.find((e) => {
      const d = e.domain.toLowerCase();
      if (d === registrable(d)) return false;
      return (
        catalog.filter((o) => registrable(o.domain.toLowerCase()) === registrable(d)).length > 1
      );
    });
    expect(shared).toBeDefined();
    const verdict = chooseSenderBinding(
      `news@${registrable(shared!.domain.toLowerCase())}`,
      candidates,
      null,
    );
    expect(verdict).toEqual({ bound: false, reason: 'platform_needs_list_id' });
  });
});
