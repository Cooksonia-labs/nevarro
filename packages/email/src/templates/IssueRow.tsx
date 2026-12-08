import '../html-attributes.js';
import { logoProxyUrl, monogramColors, monogramInitials } from '../monogram.js';
import { styles } from './styles.js';

export interface IssueRowProps {
  senderName: string;
  /** Sender domain, for the logo lookup. Empty when we don't know one. */
  domain: string;
  subject: string;
  url: string;
  snippet: string | null;
  /** Pre-formatted, e.g. "6 min read". Empty or null renders nothing. */
  readTime: string | null;
  /** Absolute origin of our API, for the `/logo` proxy. */
  apiOrigin: string;
  testId: string;
}

/** The chip's rendered size. Also the `sz` bucket input — the proxy gets 2×. */
const CHIP = 40;

/**
 * One newsletter in a digest: the publication's mark, then its name, the
 * edition's subject as the link, and the reading time.
 *
 * **The chip is the logo and the fallback at once, and that is deliberate.** A
 * mail client has no JavaScript, so the `onError` swap the web component uses
 * (`components/inbox/NewsletterLogo.tsx`) is not available here. Instead the
 * cell paints the monogram — its `bgcolor` is the tint, its text colour the ink,
 * and the `<img>`'s `alt` is the initials — and the logo simply sits on top of
 * it. Every way the image can fail resolves to the same picture:
 *
 * - **Images blocked**, which is the default in most clients, so this is the
 *   common case rather than the edge one;
 * - **the proxy 404s**, which it does by design when no usable mark exists —
 *   about 6% of the catalog, and permanently so for some publications;
 * - **the proxy 429s**, since `/logo` is rate-limited per IP and a mail client
 *   fetches through a shared image proxy.
 *
 * All three land on a coloured initials chip that looks intentional. Nothing in
 * the row's layout depends on an image arriving: the cell is a fixed 40×40 with
 * its own background, so a missing logo cannot collapse it to a blank square.
 *
 * Tables rather than divs throughout — Outlook's Word engine ignores `width` on
 * a `div`, which is what turns a neat two-column row into a stacked one.
 */
export function IssueRow({
  senderName,
  domain,
  subject,
  url,
  snippet,
  readTime,
  apiOrigin,
  testId,
}: IssueRowProps) {
  const initials = monogramInitials(senderName);
  const { bg, fg } = monogramColors(domain || senderName);
  const src = logoProxyUrl(apiOrigin, domain, senderName, CHIP);

  return (
    <table
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      border={0}
      style={styles.issueTable}
      data-testid={testId}
    >
      <tbody>
        <tr>
          <td width={CHIP} valign="top" style={styles.issueChipCell}>
            <table role="presentation" cellPadding={0} cellSpacing={0} border={0}>
              <tbody>
                <tr>
                  <td
                    width={CHIP}
                    height={CHIP}
                    align="center"
                    valign="middle"
                    bgcolor={bg}
                    style={{ ...styles.logoCell, backgroundColor: bg, color: fg }}
                  >
                    {src ? (
                      <img
                        src={src}
                        alt={initials}
                        width={CHIP}
                        height={CHIP}
                        style={styles.logoImage}
                      />
                    ) : (
                      initials
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
          <td valign="top">
            <p style={styles.sender}>{senderName}</p>
            <a href={url} style={styles.subjectLink}>
              {subject}
            </a>
            {snippet ? <p style={styles.snippet}>{snippet}</p> : null}
            {readTime ? <p style={styles.readTime}>{readTime}</p> : null}
          </td>
        </tr>
      </tbody>
    </table>
  );
}
