import { Heading, Hr, Link, Section, Text } from '@react-email/components';
import './html-attributes.js';
import { COLOR, previewLineFrom } from './brand.js';
import { EmailLayout } from './templates/EmailLayout.js';
import { IssueRow } from './templates/IssueRow.js';
import { styles } from './templates/styles.js';

export interface SavedDigestIssueProps {
  id: string;
  subject: string;
  senderName: string;
  /** Sending domain, for the publisher's logo. See `DigestIssueProps.domain`. */
  domain: string;
  snippet: string | null;
  readTimeSeconds: number | null;
  url: string;
}

export interface SavedDigestEmailProps {
  recipientEmail: string;
  /** "Aug 23 – Aug 30" — the seven days this email covers. */
  windowLabel: string;
  issues: SavedDigestIssueProps[];
  /** Combined reading time of everything saved, in seconds. */
  totalReadSeconds: number;
  /** Absolute origin of our API — the `/logo` proxy the issue chips point at. */
  apiOrigin: string;
  libraryUrl: string;
  unsubscribeUrl: string;
}

function formatReadTime(seconds: number | null): string {
  if (!seconds) return '';
  const mins = Math.round(seconds / 60);
  return mins <= 1 ? '1 min read' : `${mins} min read`;
}

/** "42 min" / "1 hr 10 min" — the whole pile, so the reader can judge the ask. */
export function formatTotalReadTime(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

export function savedDigestEmailSubject(issueCount: number): string {
  return issueCount === 1 ? 'The edition you saved this week' : `${issueCount} reads you saved`;
}

/**
 * The weekly saved-issues email.
 *
 * Only ever sent with at least one issue — the sweep skips an empty week rather
 * than mailing "you saved nothing", which would read as a scolding. The empty
 * branch below exists for the settings **preview**, where a reader who has saved
 * nothing yet should still see what the email will look like.
 */
export function SavedDigestEmail(props: SavedDigestEmailProps) {
  const { windowLabel, issues, totalReadSeconds, apiOrigin, libraryUrl, unsubscribeUrl } = props;

  // The preview line used to read `What you saved — ${windowLabel}`: the
  // heading below, then the meta line below that. Both are the first things
  // visible the instant the email opens, so the one line a client gives you
  // beside the subject was spent on nothing. Name the editions instead — the
  // same fix the daily digest got, through the same helper so they stay alike.
  const preview = previewLineFrom(issues.map((issue) => issue.subject));

  return (
    <EmailLayout
      preview={preview || `What you saved — ${windowLabel}`}
      footer={
        <>
          <Link href={unsubscribeUrl} style={styles.mutedLink}>
            Turn off saved-issue emails
          </Link>
          <br />
        </>
      }
    >
      <Heading as="h1" style={styles.h1}>
        What you saved
      </Heading>
      <Text style={styles.metaCaps}>{windowLabel}</Text>

      {issues.length === 0 ? (
        <Text style={styles.empty}>
          Nothing saved this week. Save an edition while you read and it’ll turn up here.
        </Text>
      ) : (
        <Section data-testid="saved-digest-issues">
          <Text style={styles.text}>
            You set {issues.length === 1 ? 'this one' : `these ${issues.length}`} aside
            {totalReadSeconds > 0
              ? ` — about ${formatTotalReadTime(totalReadSeconds)} of reading`
              : ''}
            .
          </Text>
          <Hr style={styles.sectionRule} />
          {issues.map((issue) => (
            <IssueRow
              key={issue.id}
              senderName={issue.senderName}
              domain={issue.domain}
              subject={issue.subject}
              url={issue.url}
              snippet={issue.snippet}
              readTime={issue.readTimeSeconds ? formatReadTime(issue.readTimeSeconds) : null}
              apiOrigin={apiOrigin}
              testId={`saved-digest-issue-${issue.id}`}
            />
          ))}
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
                  <a href={libraryUrl} style={styles.ctaLink}>
                    Open your library →
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
        </Section>
      )}
    </EmailLayout>
  );
}
