import { Heading, Hr, Link, Section, Text } from '@react-email/components';
import './html-attributes.js';
import { COLOR, oneLine, previewLineFrom } from './brand.js';
// The weekly saved-issues email owns the one total-read-time formatter. Imported
// rather than copied: a second read-time implementation is exactly what the
// hydration rules in CLAUDE.md forbid, and these two emails must round a pile of
// seconds the same way.
import { formatTotalReadTime } from './SavedDigestEmail.js';
import { EmailLayout } from './templates/EmailLayout.js';
import { IssueRow } from './templates/IssueRow.js';
import { styles } from './templates/styles.js';

export interface DigestIssueProps {
  id: string;
  subject: string;
  senderName: string;
  /**
   * The sending domain, for the publisher's logo. May be empty — the row falls
   * back to an initials chip, which is also what a reader sees whenever images
   * are blocked, so an empty domain is a normal state and not an error.
   */
  domain: string;
  snippet: string | null;
  readTimeSeconds: number | null;
  url: string;
}

export interface DigestRecommendationProps {
  senderId: string;
  senderName: string;
  reason: string;
  /**
   * Where the name links to. The block used to render as inert text — three
   * names a reader could do nothing with from inside the email, which is the
   * other half of why nobody read it.
   */
  url: string;
}

export interface DigestEmailProps {
  recipientEmail: string;
  digestDate: string;
  issues: DigestIssueProps[];
  /**
   * Everything waiting, not just what is listed. **No copy prints this** — the
   * digest deliberately says nothing about the size of the backlog.
   *
   * It is still load-bearing twice: it decides the empty-digest subject
   * (`Your digest`), and `digestSummary` asks it whether the body lists
   * *everything* before the email is allowed to claim a total reading time.
   * That second one is not reconstructible from the other props —
   * `buildDigestProps` caps at 50 editions even for a reader who asked for all
   * of them, so a cut list is not the same question as `topFiveOnly`.
   *
   * **So this is a live input with no rendered output, not a dead prop.**
   * Deleting it silently re-enables a reading time measured over five editions
   * out of twelve. The deleted `greeting` was the other shape — a rendered
   * output with no producer; don't confuse the two.
   */
  unreadCount: number;
  /**
   * The subject this email is actually being sent with, when something other
   * than `digestEmailSubject` produced it.
   *
   * Only one thing reads it — `digestPreheader`, which falls back to the
   * subject when every edition arrived untitled and would otherwise print the
   * *deterministic* subject into the body of a mail whose envelope says
   * something else. `digestEmailSubject`'s own comment says it lives in this
   * file "so the subject, the preheader and the heading cannot drift apart";
   * computing a subject elsewhere and not passing it back here is exactly how
   * that drift returns.
   *
   * Absent means "nobody overrode it", and the preheader recomputes as before.
   */
  subject?: string;
  topFiveOnly: boolean;
  includeReadingTime: boolean;
  includeRecommendations: boolean;
  recommendations: DigestRecommendationProps[];
  /** Absolute origin of our API — the `/logo` proxy the issue chips point at. */
  apiOrigin: string;
  /** Where the CTA goes: the reader's inbox on the web app. */
  inboxUrl: string;
  unsubscribeUrl: string;
}

function formatReadTime(seconds: number | null): string {
  if (!seconds) return '';
  const mins = Math.round(seconds / 60);
  return mins <= 1 ? '1 min read' : `${mins} min read`;
}

/** How many editions a `topFiveOnly` reader is shown. */
const TOP_N = 5;

/**
 * The editions this digest will actually list.
 *
 * `topFiveOnly` is a reader preference, so the subject line and the preheader
 * have to slice the same way the body does. Computing the subject off the full
 * list would name a publication that isn't in the email the reader opens.
 */
function shownIssuesOf(
  props: Pick<DigestEmailProps, 'issues' | 'topFiveOnly'>,
): DigestIssueProps[] {
  return props.topFiveOnly ? props.issues.slice(0, TOP_N) : props.issues;
}

/** Distinct publication names, in the order the digest lists them. */
function publicationNames(issues: DigestIssueProps[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const issue of issues) {
    const name = oneLine(issue.senderName);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

/**
 * Past this, a phone's mail list truncates mid-word.
 *
 * Exported because anything that *replaces* the subject — the AI subject
 * validator in `apps/api` — is held to the same ceiling. A second copy of the
 * number is a second thing to forget to change.
 */
export const SUBJECT_BUDGET = 68;

/**
 * The subject line, computed from the same props the body renders.
 *
 * It lives here rather than in the worker that sends the mail — the way
 * `savedDigestEmailSubject` already does — so the subject, the preheader and
 * the heading cannot drift apart. The version before that was inlined at the
 * enqueue as `Your reading digest — ${digestDate}`: brand first, then a long
 * `en-US` date, which is 45 characters that tell a reader nothing and truncate
 * to `Your reading digest — Mond…` on a phone.
 *
 * **It names publications and does not count anything.** It used to lead with
 * the count (`12 new issues — Platformer, Stratechery and more`) on the
 * reasoning that the number is what survives truncation usefully. That is true
 * and it is the wrong thing to survive: a mail list is read at a glance, and a
 * number sitting in it is a measure of how far behind the reader is. Someone
 * who feels behind does not open the email that told them so — they leave it,
 * which makes the next day's number bigger. The publications are the part
 * worth a glance, so they get the whole line. See `packages/ui/src/brand/
 * voice.md`, which carves email subjects out of the in-app "12 unread" rule
 * for exactly this reason.
 *
 * **`and more`, never `and 10 more`,** for the original reason: a `topFiveOnly`
 * reader is shown five rows out of `unreadCount`, so a number here would be
 * one number doing two jobs.
 */
export function digestEmailSubject(
  props: Pick<DigestEmailProps, 'issues' | 'unreadCount' | 'topFiveOnly'>,
): string {
  const shown = shownIssuesOf(props);
  const count = props.unreadCount > 0 ? props.unreadCount : shown.length;
  // The sweep skips an empty digest as spam, so this is the preview's branch.
  if (count === 0) return 'Your digest';

  const names = publicationNames(shown);
  // Every edition arrived from an untitled sender. Rare, and still better than
  // the wordmark a client scrapes when a subject is empty.
  if (names.length === 0) return 'Something new to read';

  // Longest rung first, shedding names until one fits. The old over-budget
  // fallback was the bare count — the thing being removed — so the ladder sheds
  // *names* instead, and a single 60-character publication still lands on
  // something a phone can show.
  //
  // The `and more` rungs are only offered when there really are more
  // publications: a one-publication digest must never climb down onto a rung
  // that claims otherwise.
  const rungs = [
    names.length === 1
      ? `New from ${names[0]}`
      : names.length === 2
        ? `New from ${names[0]} and ${names[1]}`
        : `New from ${names[0]}, ${names[1]} and more`,
    ...(names.length > 1 ? [`New from ${names[0]} and more`] : []),
    `New from ${names[0]}`,
  ];
  // Names long enough to exhaust the ladder exist (a publication can be named
  // anything), so the last resort carries no name at all and always fits.
  return rungs.find((rung) => rung.length <= SUBJECT_BUDGET) ?? 'New from your newsletters';
}

/**
 * The preview line, which is the one place to say *what* arrived.
 *
 * It used to read `Your Nevarro digest — ${digestDate}`, i.e. the subject again
 * in different words, so the extra line most clients give you was spent saying
 * nothing twice. Edition subjects are what a reader is actually deciding on.
 *
 * Falls back to the subject only when every edition arrived untitled, which is
 * still better than the wordmark a client scrapes when there is no preheader.
 *
 * **`props.subject` wins that fallback when it is set.** Otherwise a digest
 * whose subject was written somewhere else would show the deterministic line in
 * the preview text while the envelope carried the other one — two subjects for
 * one email, which is the drift this function's neighbour exists to prevent.
 */
function digestPreheader(
  props: Pick<DigestEmailProps, 'issues' | 'unreadCount' | 'topFiveOnly' | 'subject'>,
) {
  const line = previewLineFrom(shownIssuesOf(props).map((issue) => issue.subject));
  return line || props.subject?.trim() || digestEmailSubject(props);
}

/** Past three names the sentence stops being one line on a phone. */
const SUMMARY_NAME_LIMIT = 3;

/**
 * One sentence under the date: who this digest is from, and how long it would
 * take to read.
 *
 * There was nothing here at all once. The `greeting` prop was the only thing
 * that could have filled the slot and **no producer ever set it**, so the
 * sentence existed solely in a test fixture while every real digest went out
 * with a bare date above a list. This sentence now occupies that slot and
 * `greeting` is gone.
 *
 * **It names publications instead of counting issues.** It used to open
 * `3 unread issues from 3 publications`, which is two counts and a word
 * (`unread`) that frames the whole email as a backlog. Naming the publications
 * costs the same line and tells the reader something they might act on. Past
 * `SUMMARY_NAME_LIMIT` names it falls back to `and more` rather than a number,
 * for the same reason the subject does.
 *
 * The reading-time clause is held to the same hard rule as before: it appears
 * only when the email lists *everything* that is unread. A `topFiveOnly` digest
 * claiming "about 24 min of reading" would be timing five of twelve. That gate
 * still reads `unreadCount` — the count left the copy, not the arithmetic.
 * `includeReadingTime` and a complete set of `readTimeSeconds` are both still
 * required: an excerpt-only feed edition has no honest read time, and no
 * surface may claim one for it.
 */
function digestSummary(
  props: Pick<DigestEmailProps, 'issues' | 'unreadCount' | 'topFiveOnly' | 'includeReadingTime'>,
): string {
  const shown = shownIssuesOf(props);
  const names = publicationNames(shown);
  if (names.length === 0) return '';

  const listed = names.slice(0, SUMMARY_NAME_LIMIT);
  const from =
    names.length > SUMMARY_NAME_LIMIT
      ? `${listed.join(', ')} and more`
      : listed.length === 1
        ? listed[0]!
        : `${listed.slice(0, -1).join(', ')} and ${listed[listed.length - 1]}`;

  // `complete` is "the body lists everything that is waiting", which is still a
  // question about `unreadCount` even though no copy prints it.
  const unread = props.unreadCount > 0 ? props.unreadCount : shown.length;
  const complete = shown.length === unread;
  const timed = shown.length > 0 && shown.every((issue) => (issue.readTimeSeconds ?? 0) > 0);
  const total = shown.reduce((sum, issue) => sum + (issue.readTimeSeconds ?? 0), 0);
  const reading =
    props.includeReadingTime && complete && timed
      ? ` — about ${formatTotalReadTime(total)} of reading`
      : '';

  return `From ${from}${reading}.`;
}

export function DigestEmail(props: DigestEmailProps) {
  const {
    digestDate,
    topFiveOnly,
    includeReadingTime,
    includeRecommendations,
    recommendations,
    apiOrigin,
    inboxUrl,
    unsubscribeUrl,
  } = props;

  const shownIssues = shownIssuesOf(props);
  // Empty when every edition came from an untitled sender, which is the one
  // case where there is nothing honest to say in this slot.
  const summary = digestSummary(props);

  return (
    <EmailLayout
      preview={digestPreheader(props)}
      footer={
        <>
          <Link href={unsubscribeUrl} style={styles.mutedLink}>
            Unsubscribe from digests
          </Link>
          <br />
        </>
      }
    >
      {/* "Your digest", not "Your Nevarro digest" — the masthead directly above
          already says whose it is, and repeating it reads as a form letter. */}
      <Heading as="h1" style={styles.h1}>
        Your digest
      </Heading>
      {/* The date, and only the date. This used to append `· ${unreadCount}
          unread`, which put the backlog number in the largest, boldest piece of
          meta in the email. */}
      <Text style={styles.metaCaps}>{digestDate}</Text>

      {summary ? <Text style={styles.text}>{summary}</Text> : null}

      {shownIssues.length === 0 ? (
        <Text style={styles.empty}>
          Nothing new today. Add a newsletter to start receiving issues here.
        </Text>
      ) : (
        <Section data-testid="digest-issues">
          <Text style={styles.sectionLabel}>
            {topFiveOnly ? 'Top issues today' : 'Unread issues'}
          </Text>
          <Hr style={styles.sectionRule} />
          {shownIssues.map((issue) => (
            <IssueRow
              key={issue.id}
              senderName={issue.senderName}
              domain={issue.domain}
              subject={issue.subject}
              url={issue.url}
              snippet={issue.snippet}
              readTime={
                includeReadingTime && issue.readTimeSeconds
                  ? formatReadTime(issue.readTimeSeconds)
                  : null
              }
              apiOrigin={apiOrigin}
              testId={`digest-issue-${issue.id}`}
            />
          ))}
          {/* `+N more in your inbox` lived here. It was the plainest statement
              of the backlog in the email, and the CTA directly below already
              offers the inbox without putting a number on what is in it. */}
          <table
            role="presentation"
            cellPadding={0}
            cellSpacing={0}
            border={0}
            align="center"
            style={styles.ctaWrap}
          >
            <tbody>
              <tr>
                <td bgcolor={COLOR.accent} style={styles.ctaCell}>
                  <a href={inboxUrl} style={styles.ctaLink}>
                    Open your inbox →
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
        </Section>
      )}

      {includeRecommendations && recommendations.length > 0 ? (
        <>
          <Hr style={styles.hr} />
          <Section data-testid="digest-recommendations">
            <Text style={styles.sectionLabel}>Recommended for you</Text>
            <Hr style={styles.sectionRule} />
            {recommendations.map((rec) => (
              <Text key={rec.senderId} style={styles.rec}>
                <a href={rec.url} style={styles.recLink}>
                  {rec.senderName}
                </a>{' '}
                — {rec.reason}
              </Text>
            ))}
          </Section>
        </>
      ) : null}
    </EmailLayout>
  );
}
