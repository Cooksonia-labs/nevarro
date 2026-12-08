import { describe, expect, it } from 'vitest';
import {
  digestEmailSubject,
  renderDigestEmail,
  renderSavedDigestEmail,
  savedDigestEmailSubject,
  type DigestEmailProps,
  type DigestIssueProps,
  type SavedDigestEmailProps,
} from '@nevarro/email';

/**
 * What the two digests say before a reader opens them: the subject line and the
 * preview line beside it.
 *
 * Every one of those slots used to restate something the reader was about to
 * see anyway. The daily's subject was `Your reading digest — Monday, October 9,
 * 2026` (enqueued in the worker) over a preheader reading `Your Nevarro digest
 * — Monday, October 9, 2026` (set in the template) over a heading saying a
 * third thing; the weekly's preheader was `What you saved — <window>`, which is
 * its own heading followed by its own meta line. Nothing asserted any of it,
 * which is how the daily's mismatch stayed open across two follow-ups.
 *
 * Pure render, no DB.
 */

function issue(over: Partial<DigestIssueProps> = {}): DigestIssueProps {
  return {
    id: 'i1',
    subject: 'The Hugging Face attack',
    senderName: 'Platformer',
    domain: 'platformer.news',
    snippet: 'A supply-chain story.',
    readTimeSeconds: 540,
    url: 'https://nevarroapp.com/issue/i1',
    ...over,
  };
}

const BASE: DigestEmailProps = {
  recipientEmail: 'reader@example.com',
  digestDate: 'Tuesday, September 1, 2026',
  issues: [issue()],
  unreadCount: 1,
  topFiveOnly: false,
  includeReadingTime: true,
  includeRecommendations: false,
  recommendations: [],
  apiOrigin: 'https://api.nevarroapp.com',
  inboxUrl: 'https://nevarroapp.com/home',
  unsubscribeUrl: 'https://nevarroapp.com/settings/digest',
};

function props(over: Partial<DigestEmailProps> = {}): DigestEmailProps {
  return { ...BASE, ...over };
}

describe('digestEmailSubject', () => {
  it('names who it is from', () => {
    expect(digestEmailSubject(props())).toBe('New from Platformer');
  });

  it('names both publications when there are exactly two', () => {
    expect(
      digestEmailSubject(
        props({
          issues: [issue(), issue({ id: 'i2', senderName: 'Stratechery' })],
          unreadCount: 2,
        }),
      ),
    ).toBe('New from Platformer and Stratechery');
  });

  it('names two and stops, rather than listing a publication per comma', () => {
    expect(
      digestEmailSubject(
        props({
          issues: [
            issue(),
            issue({ id: 'i2', senderName: 'Stratechery' }),
            issue({ id: 'i3', senderName: 'Node Weekly' }),
          ],
          unreadCount: 3,
        }),
      ),
    ).toBe('New from Platformer, Stratechery and more');
  });

  it('collapses repeats, so three editions of one publication name it once', () => {
    expect(
      digestEmailSubject(
        props({
          issues: [issue(), issue({ id: 'i2' }), issue({ id: 'i3' })],
          unreadCount: 3,
        }),
      ),
    ).toBe('New from Platformer');
  });

  /**
   * **The assertion that catches a partial revert of this change.**
   *
   * The subject used to lead with `unreadCount` (`12 new issues — Platformer,
   * Stratechery and more`). It no longer mentions it at all: a number sitting in
   * a mail list is a measure of how far behind the reader is, and someone who
   * feels behind does not open the email that told them so.
   *
   * Two props differing *only* in `unreadCount` — 1 against 97 — must produce
   * the identical string. Reinstating any count-bearing form fails this.
   */
  it('says the same thing whether one edition is waiting or ninety-seven', () => {
    const issues = [issue(), issue({ id: 'i2', senderName: 'Stratechery' })];

    expect(digestEmailSubject(props({ issues, unreadCount: 1 }))).toBe(
      digestEmailSubject(props({ issues, unreadCount: 97 })),
    );
    expect(digestEmailSubject(props({ issues, unreadCount: 97 }))).not.toMatch(/\d/);
  });

  /**
   * The publication the `topFiveOnly` slice cuts is the **second** name, where
   * the slice is load-bearing. An earlier version of this suite seeded six
   * editions and asserted the *sixth* publication was absent — but the subject
   * only ever prints two names, so dropping the sixth changed nothing either
   * way, and ignoring `topFiveOnly` entirely passed the whole file.
   */
  it('never names a publication the body does not list', () => {
    const subject = digestEmailSubject(
      props({
        issues: [
          issue({ id: 'a' }),
          issue({ id: 'b' }),
          issue({ id: 'c' }),
          issue({ id: 'd' }),
          issue({ id: 'e' }),
          issue({ id: 'f', senderName: 'Stratechery' }),
        ],
        unreadCount: 6,
        topFiveOnly: true,
      }),
    );

    expect(subject).toBe('New from Platformer');
    expect(subject).not.toContain('Stratechery');
  });

  /**
   * `senderName` is whatever an inbound `From` header carried, and this string
   * is handed to a mail header. A bare CRLF in it is header injection, not a
   * cosmetic problem.
   */
  it('refuses to carry a newline out of a publication name', () => {
    const subject = digestEmailSubject(
      props({
        issues: [issue({ senderName: 'Platformer\r\nBcc: victim@example.com' })],
      }),
    );

    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe('New from Platformer Bcc: victim@example.com');
  });

  it('strips the control characters that are not whitespace', () => {
    expect(
      digestEmailSubject(props({ issues: [issue({ senderName: 'Plat\u0000for\u007fmer' })] })),
    ).toBe('New from Plat for mer');
  });

  /**
   * The ladder sheds *names*, not a count — the bare count used to be the
   * over-budget fallback, and it is the thing being removed.
   *
   * `New from <47 chars> and Stratechery` is 72, over the 68-character budget,
   * so it steps down to the `and more` rung at 65. Delete that rung and this
   * drops straight to `New from your newsletters` and fails.
   */
  it('sheds a name rather than the whole line when two publications overrun', () => {
    const subject = digestEmailSubject(
      props({
        issues: [
          issue({ senderName: 'The Exceptionally Long Publication Name Gazette' }),
          issue({ id: 'i2', senderName: 'Stratechery' }),
        ],
        unreadCount: 4,
      }),
    );

    expect(subject).toBe('New from The Exceptionally Long Publication Name Gazette and more');
    expect(subject.length).toBeLessThanOrEqual(68);
  });

  /** One name long enough to exhaust the ladder lands on the nameless rung. */
  it('gives up the name entirely when even one will not fit', () => {
    const subject = digestEmailSubject(
      props({
        issues: [
          issue({ senderName: 'The Exceptionally Long Publication Name Gazette Weekly Dispatch' }),
        ],
        unreadCount: 4,
      }),
    );

    expect(subject).toBe('New from your newsletters');
    expect(subject.length).toBeLessThanOrEqual(68);
  });

  /**
   * A one-publication digest must never climb down onto a rung that claims
   * otherwise. 54 characters still fits the full form, so this also pins that
   * the ladder does not fire when it has no need to.
   */
  it('never says "and more" about a single publication', () => {
    const subject = digestEmailSubject(
      props({
        issues: [issue({ senderName: 'The Exceptionally Long Publication Name Gazette Weekly' })],
      }),
    );

    expect(subject).toBe('New from The Exceptionally Long Publication Name Gazette Weekly');
    expect(subject).not.toContain('and more');
  });

  it('keeps every subject inside the phone budget', () => {
    const cases = [
      props(),
      props({ issues: [issue(), issue({ id: 'i2', senderName: 'Stratechery' })], unreadCount: 2 }),
      props({
        issues: [
          issue({ senderName: 'Platformer' }),
          issue({ id: 'i2', senderName: 'Stratechery' }),
          issue({ id: 'i3', senderName: 'Node Weekly' }),
        ],
        unreadCount: 31,
      }),
    ];

    for (const candidate of cases) {
      expect(digestEmailSubject(candidate).length).toBeLessThanOrEqual(68);
    }
  });

  /** The sweep skips an empty digest as spam, but the settings preview renders one. */
  it('falls back to the heading for the empty preview', () => {
    expect(digestEmailSubject(props({ issues: [], unreadCount: 0 }))).toBe('Your digest');
  });

  /**
   * Distinct from the empty case above: something *did* arrive, so the subject
   * says so — it just cannot say from whom. The sweep sends this one, which is
   * why it does not reuse the empty digest's `Your digest`.
   */
  it('survives a publication with no name at all', () => {
    expect(digestEmailSubject(props({ issues: [issue({ senderName: '' })] }))).toBe(
      'Something new to read',
    );
  });
});

/**
 * `<Preview>` emits the text and then a long run of invisible padding inside a
 * nested `<div>`, so the client cannot scrape body copy into the preview line.
 * Cut at that inner tag rather than trying to strip the padding — it is raw
 * zero-width characters, not entities.
 */
function preheaderOf(html: string): string {
  return (/<div[^>]*display:\s*none[^>]*>([\s\S]*?)(?:<div|<\/div>)/i.exec(html)?.[1] ?? '').trim();
}

describe('the digest preheader', () => {
  it('says what arrived, not the brand and the date again', async () => {
    const { html } = await renderDigestEmail(
      props({
        issues: [
          issue(),
          issue({ id: 'i2', subject: 'Node Weekly 583', senderName: 'Node Weekly' }),
        ],
        unreadCount: 2,
      }),
    );

    const preheader = preheaderOf(html);
    expect(preheader).toBe('The Hugging Face attack · Node Weekly 583');
    expect(preheader).not.toContain('Nevarro digest');
    expect(preheader).not.toContain('Tuesday, September 1, 2026');
  });

  /** Spending the preview line restating the subject is the bug this closes. */
  it('never just repeats the subject line', async () => {
    const p = props({
      issues: [issue(), issue({ id: 'i2', subject: 'Node Weekly 583' })],
      unreadCount: 2,
    });
    const { html } = await renderDigestEmail(p);

    expect(preheaderOf(html)).not.toBe(digestEmailSubject(p));
  });

  it('lists at most three editions', async () => {
    const { html } = await renderDigestEmail(
      props({
        issues: [
          issue({ id: 'a', subject: 'One' }),
          issue({ id: 'b', subject: 'Two' }),
          issue({ id: 'c', subject: 'Three' }),
          issue({ id: 'd', subject: 'Four' }),
        ],
        unreadCount: 4,
      }),
    );

    const preheader = preheaderOf(html);
    expect(preheader).toBe('One · Two · Three');
    expect(preheader).not.toContain('Four');
  });

  it('stops before it overruns the preview a client shows', async () => {
    const long = 'A subject of some considerable and quite deliberate length indeed';
    const { html } = await renderDigestEmail(
      props({
        issues: [
          issue({ id: 'a', subject: long }),
          issue({ id: 'b', subject: long }),
          issue({ id: 'c', subject: long }),
        ],
        unreadCount: 3,
      }),
    );

    const preheader = preheaderOf(html);
    expect(preheader).toBe(long);
    expect(preheader.length).toBeLessThanOrEqual(100);
  });

  it('falls back to the subject when every edition arrived untitled', async () => {
    const p = props({ issues: [issue({ subject: '' })] });
    const { html } = await renderDigestEmail(p);

    expect(preheaderOf(html)).toBe(digestEmailSubject(p));
  });
});

/**
 * The summary sentence under the date.
 *
 * There was nothing in this slot. The `greeting` prop was the only thing that
 * could have filled it and **no producer ever set it** — `buildDigestProps`
 * omitted the key entirely — so the sentence lived only in
 * `email-brand.test.ts`'s fixture while every real digest went out as a bare
 * date above a list. The sentence now occupies the slot and `greeting` is gone.
 */
describe('the digest summary sentence', () => {
  /**
   * The summary is the only line in the rendered text that opens with `From `.
   *
   * The previous version of this helper grepped for `/unread issue/`, which is
   * the phrase this change removed — so on the first run every `summaryOf`
   * assertion was comparing against `''`. That failed loudly, which was lucky:
   * the sibling `not.toMatch(/unread issue/)` at the foot of this block went
   * *vacuously* green instead, proving nothing about an email that no longer
   * contains the phrase anywhere. It is now anchored to the new copy, and the
   * empty-digest case carries a positive control so it cannot go hollow the
   * same way again.
   */
  async function summaryOf(over: Partial<DigestEmailProps>): Promise<string> {
    const { text } = await renderDigestEmail(props(over));
    return (
      text
        .split('\n')
        .find((line) => /^From /.test(line.trim()))
        ?.trim() ?? ''
    );
  }

  it('names the publications the editions came from', async () => {
    expect(
      await summaryOf({
        issues: [
          issue({ readTimeSeconds: null }),
          issue({ id: 'i2', senderName: 'Stratechery', readTimeSeconds: null }),
        ],
        unreadCount: 2,
      }),
    ).toBe('From Platformer and Stratechery.');
  });

  it('names one publication when everything came from one', async () => {
    expect(await summaryOf({ issues: [issue({ readTimeSeconds: null })] })).toBe(
      'From Platformer.',
    );
  });

  /** Three fit; a fourth becomes `and more` rather than a number. */
  it('stops at three names and does not count the rest', async () => {
    expect(
      await summaryOf({
        issues: [
          issue({ id: 'a', senderName: 'Platformer', readTimeSeconds: null }),
          issue({ id: 'b', senderName: 'Stratechery', readTimeSeconds: null }),
          issue({ id: 'c', senderName: 'Node Weekly', readTimeSeconds: null }),
          issue({ id: 'd', senderName: 'Hidden Publication', readTimeSeconds: null }),
        ],
        unreadCount: 4,
      }),
    ).toBe('From Platformer, Stratechery, Node Weekly and more.');
  });

  it('adds the reading time when the digest lists everything and times it all', async () => {
    expect(
      await summaryOf({
        issues: [issue({ readTimeSeconds: 540 }), issue({ id: 'i2', readTimeSeconds: 960 })],
        unreadCount: 2,
      }),
    ).toBe('From Platformer — about 25 min of reading.');
  });

  /**
   * An excerpt-only feed edition has no honest read time, and no surface may
   * claim one for it. One untimed edition poisons the total, so the clause goes.
   */
  it('claims no reading time when a single edition has none', async () => {
    expect(
      await summaryOf({
        issues: [issue({ readTimeSeconds: 540 }), issue({ id: 'i2', readTimeSeconds: null })],
        unreadCount: 2,
      }),
    ).toBe('From Platformer.');
  });

  it('respects the reader turning reading times off', async () => {
    expect(
      await summaryOf({
        issues: [issue({ readTimeSeconds: 540 })],
        includeReadingTime: false,
      }),
    ).toBe('From Platformer.');
  });

  /**
   * The trap this guards: a `topFiveOnly` digest that said "12 unread issues …
   * about 24 min of reading" would be timing five of the twelve.
   */
  it('claims no reading time for a backlog it only shows the top of', async () => {
    expect(
      await summaryOf({
        issues: Array.from({ length: 8 }, (_, n) => issue({ id: `t${n}`, readTimeSeconds: 300 })),
        unreadCount: 12,
        topFiveOnly: true,
      }),
    ).toBe('From Platformer.');
  });

  /**
   * **`complete` is not `!topFiveOnly`, and this is the case that proves it.**
   *
   * `buildDigestProps` caps at 50 editions even for a reader who asked for
   * everything (`issueLimit = prefs.topFiveOnly ? 5 : 50`). So a reader with 80
   * unread gets a list that was cut, and the email must not claim a total
   * reading time over it. The only prop that can detect that is `unreadCount` —
   * which is why it survives this change despite no copy printing it.
   *
   * Simplify `complete` to `!props.topFiveOnly`, or to `issues.length < 50`,
   * and this fails.
   */
  it('claims no reading time for a list the service truncated at fifty', async () => {
    expect(
      await summaryOf({
        issues: Array.from({ length: 50 }, (_, n) => issue({ id: `t${n}`, readTimeSeconds: 300 })),
        unreadCount: 80,
        topFiveOnly: false,
      }),
    ).toBe('From Platformer.');
  });

  /** Names the publications in the email, not the ones in the backlog. */
  it('names only the publications the body lists', async () => {
    expect(
      await summaryOf({
        issues: [
          issue({ id: 'a', readTimeSeconds: null }),
          issue({ id: 'b', readTimeSeconds: null }),
          issue({ id: 'c', readTimeSeconds: null }),
          issue({ id: 'd', senderName: 'Stratechery', readTimeSeconds: null }),
          issue({ id: 'e', senderName: 'Stratechery', readTimeSeconds: null }),
          issue({ id: 'f', senderName: 'Node Weekly', readTimeSeconds: null }),
        ],
        unreadCount: 6,
        topFiveOnly: true,
      }),
    ).toBe('From Platformer and Stratechery.');
  });

  /**
   * Carries its own positive control. Asserting only the absence would pass
   * just as happily against a template that had stopped emitting the sentence
   * altogether — which is precisely how the previous version of this test
   * stopped meaning anything.
   */
  it('is absent from an empty digest, which has nothing to summarise', async () => {
    const empty = await renderDigestEmail(props({ issues: [], unreadCount: 0 }));
    expect(empty.text).not.toMatch(/^From /m);
    expect(empty.html).toContain('Nothing new today');

    const populated = await renderDigestEmail(props());
    expect(populated.text).toMatch(/^From /m);
  });

  /**
   * The whole point of the change, as one assertion over the rendered email:
   * **no count reaches the reader.** 97 editions waiting, five shown.
   *
   * Asserted on the plain text only, deliberately. The HTML carries
   * `logoProxyUrl`'s `/logo?domain=…&sz=…` query strings, so a bare digit
   * search there would match a size parameter and report a failure that is not
   * one. The structural strings are checked against the HTML instead.
   */
  it('puts no number anywhere a reader can see', async () => {
    const { html, text } = await renderDigestEmail(
      props({
        issues: Array.from({ length: 5 }, (_, n) =>
          issue({ id: `x${n}`, readTimeSeconds: null, subject: `Edition ${'A'.repeat(n + 1)}` }),
        ),
        unreadCount: 97,
        topFiveOnly: true,
      }),
    );

    expect(text).not.toContain('97');
    expect(text).not.toMatch(/\d+ (new|unread) issues?/);
    expect(html).not.toContain('more in your inbox');
    expect(html).not.toContain('unread');
  });
});

/**
 * The weekly saved-issues email's preview line.
 *
 * Its subject was already fine — `savedDigestEmailSubject` counts ("3 reads you
 * saved") — but the preheader restated the heading and the meta line sitting
 * directly beneath it. Same fix as the daily, through the same
 * `previewLineFrom` helper, so the two cannot drift apart.
 */
describe('the weekly saved-issues preheader', () => {
  function savedIssue(over: Partial<SavedDigestEmailProps['issues'][number]> = {}) {
    return {
      id: 's1',
      subject: 'The case against the agentic browser',
      senderName: 'Stratechery',
      domain: 'stratechery.com',
      snippet: 'Aggregation theory says the browser was never the point.',
      readTimeSeconds: 720,
      url: 'https://nevarroapp.com/issue/s1',
      ...over,
    };
  }

  function savedProps(over: Partial<SavedDigestEmailProps> = {}): SavedDigestEmailProps {
    return {
      recipientEmail: 'reader@example.com',
      windowLabel: 'Aug 23 – Aug 30',
      issues: [savedIssue()],
      totalReadSeconds: 720,
      apiOrigin: 'https://api.nevarroapp.com',
      libraryUrl: 'https://nevarroapp.com/library',
      unsubscribeUrl: 'https://nevarroapp.com/settings/digest',
      ...over,
    };
  }

  it('names the editions instead of repeating the heading and the window', async () => {
    const { html } = await renderSavedDigestEmail(
      savedProps({
        issues: [savedIssue(), savedIssue({ id: 's2', subject: 'Node Weekly 583' })],
      }),
    );

    const preheader = preheaderOf(html);
    expect(preheader).toBe('The case against the agentic browser · Node Weekly 583');
    expect(preheader).not.toContain('What you saved');
    expect(preheader).not.toContain('Aug 23 – Aug 30');
  });

  it('does not simply repeat the subject either', async () => {
    const p = savedProps({
      issues: [savedIssue(), savedIssue({ id: 's2', subject: 'Node Weekly 583' })],
    });
    const { html } = await renderSavedDigestEmail(p);

    expect(preheaderOf(html)).not.toBe(savedDigestEmailSubject(p.issues.length));
  });

  it('shares the daily digest budget rather than keeping its own', async () => {
    const long = 'A subject of some considerable and quite deliberate length indeed';
    const { html } = await renderSavedDigestEmail(
      savedProps({
        issues: [savedIssue({ id: 'a', subject: long }), savedIssue({ id: 'b', subject: long })],
      }),
    );

    const preheader = preheaderOf(html);
    expect(preheader).toBe(long);
    expect(preheader.length).toBeLessThanOrEqual(100);
  });

  /**
   * The sweep skips an empty week, but the settings preview renders one — and a
   * missing preheader is the case where a client scrapes the wordmark and shows
   * "nevarro nevarro", so the old line is the right fallback rather than none.
   */
  it('keeps the old line for the empty-week preview', async () => {
    const { html } = await renderSavedDigestEmail(savedProps({ issues: [], totalReadSeconds: 0 }));
    expect(preheaderOf(html)).toBe('What you saved — Aug 23 – Aug 30');
  });
});
