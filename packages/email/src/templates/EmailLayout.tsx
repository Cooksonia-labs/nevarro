import type { ReactNode } from 'react';
import { Body, Container, Head, Html, Link, Preview, Section, Text } from '@react-email/components';
import { COLOR, SITE_URL } from '../brand.js';
import { styles } from './styles.js';

export interface EmailLayoutProps {
  /** Inbox preview line. Required — without one, clients scrape the wordmark. */
  preview: string;
  /** Extra line above the standard sign-off, e.g. an unsubscribe link. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * The shell every react-email template renders through — the counterpart to
 * `renderShell` in `../brand.ts`, so the digests and the string-built
 * transactional mail wear the same wordmark, palette and footer.
 *
 * This file existed with zero importers while both digests each carried their
 * own `<Html>`/`<Body>`/`<Container>` and a private grey palette, which is how
 * the most frequently-sent email in the product ended up with no mark on it.
 *
 * `color-scheme: light only` and explicit background colours, matching the
 * string shell: clients that invert honour the declaration, and a design that
 * states its backgrounds cannot be half-inverted into black-on-black.
 *
 * The masthead is unconditional rather than a `masthead?: boolean` prop. Every
 * consumer wants it, so a flag would only add a branch nobody renders — and an
 * unrendered branch in this package is the exact thing that let the digest go
 * unbranded for so long.
 *
 * `renderShell` in `../brand.ts` paints the same band for the string-built
 * transactional mail, and the two are meant to match: same accent, same 11px
 * top-only radius, same 18px/32px cell, same ice double-r. Transactional mail
 * used to keep a quiet 15px accent-on-white wordmark instead, which left the
 * password reset — the only route back into a locked-out account — the least
 * branded thing the product sent. Change the band here and change it there.
 */
export function EmailLayout({ preview, footer, children }: EmailLayoutProps) {
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Section style={styles.outerCell}>
          <Container style={styles.container}>
            {/* A table, not a styled div, and with `bgcolor` as well as the
                inline background: Outlook drops the CSS and would leave the
                wordmark white-on-white. Type, not an image — the one mark that
                must never depend on a fetch. */}
            <table
              role="presentation"
              width="100%"
              cellPadding={0}
              cellSpacing={0}
              border={0}
              bgcolor={COLOR.accent}
              style={styles.masthead}
            >
              <tbody>
                <tr>
                  <td style={styles.mastheadCell}>
                    <p style={styles.mastheadWordmark}>
                      neva<span style={styles.mastheadAccent}>rr</span>o
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
            <Section style={styles.containerBody}>{children}</Section>
          </Container>
          <Text style={styles.footer}>
            {footer}
            Sent by{' '}
            <Link href={SITE_URL} style={styles.mutedLink}>
              Nevarro
            </Link>{' '}
            — the focused newsletter inbox.
          </Text>
        </Section>
      </Body>
    </Html>
  );
}
