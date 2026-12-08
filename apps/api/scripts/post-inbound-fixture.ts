import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';

/**
 * Post a message to the local inbound endpoint as if a provider had sent it —
 * correctly signed, so it exercises the real verification path rather than
 * bypassing it.
 *
 * Exists because the other two local loops can't reach everything: the
 * `dev/eml-drop/` watcher only speaks Postmark, and `POST /import/eml`
 * force-rewrites the recipient to the uploader's own address (so it can never
 * exercise a per-source alias). This one lets you drive any provider, with any
 * envelope recipient.
 *
 * Usage:
 *   pnpm --filter @nevarro/api post-inbound -- --provider postmark \
 *     --to u-abc12345+stratechery@in.nevarroapp.com
 *   pnpm --filter @nevarro/api post-inbound -- --provider mailgun --to <alias>
 *   pnpm --filter @nevarro/api post-inbound -- --provider ses --eml ./issue.eml
 *   pnpm --filter @nevarro/api post-inbound -- --provider cloudflare --eml ./issue.eml
 *
 * Flags: --provider postmark|mailgun|ses|cloudflare  --to <address>
 *        --from <address>  --subject <text>  --eml <path>  --url <base>
 *        --fail-auth  --message-id <id>  --bad-token  --no-token  --garbage
 *
 * `--message-id` defaults to a fresh value per run, so two runs are two
 * distinct deliveries. Pin it to the same value twice to drive the duplicate
 * path — that is the only way to exercise `message_key` idempotency by hand.
 *
 * The last three flags drive the *failure* paths, which is the harder half to
 * reproduce and the half that was invisible until every drop point started
 * naming itself. They are distinct layers and must not be conflated:
 *   --fail-auth   the message is transported fine but fails SPF/DKIM/DMARC.
 *                 Stored, classified `spoof`, never ingested. Answers 200.
 *   --bad-token   the transport credential is wrong -> 401 auth_credential_mismatch
 *   --no-token    no credential presented at all -> 401 auth_credential_absent
 *   --garbage     authenticated, but the bytes are not MIME -> 400 mime_parse_failed
 */

interface Args {
  provider: 'postmark' | 'mailgun' | 'ses' | 'cloudflare';
  to: string;
  from: string;
  subject: string;
  eml: string | null;
  url: string;
  failAuth: boolean;
  messageId: string;
  badToken: boolean;
  noToken: boolean;
  garbage: boolean;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string): string | null => {
    const i = argv.indexOf(`--${name}`);
    return i !== -1 && argv[i + 1] ? (argv[i + 1] as string) : null;
  };
  const provider = (get('provider') ?? 'postmark') as Args['provider'];
  if (!['postmark', 'mailgun', 'ses', 'cloudflare'].includes(provider)) {
    throw new Error(`unknown provider: ${provider}`);
  }
  return {
    provider,
    to: get('to') ?? 'ingest@in.nevarroapp.com',
    from: get('from') ?? 'Stratechery <letters@stratechery.com>',
    subject: get('subject') ?? 'A local test edition',
    eml: get('eml'),
    url: get('url') ?? 'http://localhost:3000',
    failAuth: argv.includes('--fail-auth'),
    messageId: get('message-id') ?? `local-${Date.now()}`,
    badToken: argv.includes('--bad-token'),
    noToken: argv.includes('--no-token'),
    garbage: argv.includes('--garbage'),
  };
}

/** The bare address out of `Display Name <addr>`, for the SMTP envelope. */
function bareAddress(value: string): string {
  const open = value.lastIndexOf('<');
  const close = value.lastIndexOf('>');
  return open !== -1 && close > open ? value.slice(open + 1, close).trim() : value.trim();
}

const PASSING_AUTH = 'mx; dkim=pass header.d=stratechery.com; spf=pass; dmarc=pass';
const FAILING_AUTH = 'mx; dkim=fail; spf=fail; dmarc=fail';

function bodyHtml(subject: string): string {
  return `<h1>${subject}</h1><p>A readable paragraph long enough to look like a real edition of a newsletter rather than a bare test string.</p>`;
}

/** Raw RFC822 bytes — shared by the two providers that post MIME on the wire. */
function buildRawMime(args: Args, authHeader: string): Buffer {
  if (args.garbage) {
    return Buffer.from('this is not a MIME message\x00\x01\x02', 'utf8');
  }
  if (args.eml !== null) return readFileSync(args.eml);
  return Buffer.from(
    [
      `From: ${args.from}`,
      `To: ${args.to}`,
      `Subject: ${args.subject}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${args.messageId}@stratechery.com>`,
      `Authentication-Results: ${authHeader}`,
      'List-Unsubscribe: <https://stratechery.com/unsub>',
      'Content-Type: text/html; charset=utf-8',
      '',
      bodyHtml(args.subject),
      '',
    ].join('\r\n'),
    'utf8',
  );
}

/**
 * A Buffer body means raw MIME and must go on the wire untouched; a plain
 * object is JSON. Typed as a union rather than `unknown` so `main` cannot
 * quietly JSON-stringify the Buffer.
 */
type FixtureBody = Buffer | Record<string, unknown>;

function build(args: Args): { body: FixtureBody; headers: Record<string, string> } {
  const config = loadConfig();
  const authHeader = args.failAuth ? FAILING_AUTH : PASSING_AUTH;

  if (args.provider === 'cloudflare') {
    const secret = config.CLOUDFLARE_INBOUND_SECRET;
    if (!secret && !args.noToken) {
      throw new Error('CLOUDFLARE_INBOUND_SECRET is not set — the request would 401');
    }
    const headers: Record<string, string> = {
      'content-type': 'message/rfc822',
      // The Worker forwards the envelope verbatim, `+tag` intact. It is the
      // only reliable routing target and half the intake idempotency key, so
      // sending it is not optional.
      'x-nevarro-envelope-to': args.to,
      'x-nevarro-envelope-from': bareAddress(args.from),
    };
    if (!args.noToken) {
      headers['x-nevarro-inbound-token'] = args.badToken
        ? 'not-the-real-token'
        : (secret as string);
    }
    return { headers, body: buildRawMime(args, authHeader) };
  }

  if (args.provider === 'postmark') {
    return {
      headers: {
        'content-type': 'application/json',
        ...(args.noToken
          ? {}
          : {
              'x-postmark-webhook-token': args.badToken
                ? 'not-the-real-token'
                : config.POSTMARK_INBOUND_SECRET,
            }),
      },
      body: {
        MessageID: args.messageId,
        From: args.from,
        To: args.to,
        OriginalRecipient: args.to,
        Subject: args.subject,
        TextBody: `${args.subject}\n\nA readable paragraph long enough to look like a real edition.`,
        HtmlBody: bodyHtml(args.subject),
        Date: new Date().toUTCString(),
        Headers: [
          { Name: 'Authentication-Results', Value: authHeader },
          { Name: 'List-Unsubscribe', Value: '<https://stratechery.com/unsub>' },
        ],
      },
    };
  }

  if (args.provider === 'mailgun') {
    const key = config.MAILGUN_SIGNING_KEY;
    if (!key) throw new Error('MAILGUN_SIGNING_KEY is not set — the request would 401');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const token = args.messageId;
    return {
      headers: { 'content-type': 'application/json' },
      body: {
        timestamp,
        token,
        signature: createHmac('sha256', key).update(`${timestamp}${token}`).digest('hex'),
        from: args.from,
        recipient: args.to,
        subject: args.subject,
        'body-plain': `${args.subject}\n\nA readable paragraph.`,
        'body-html': bodyHtml(args.subject),
        'Message-Id': `<${args.messageId}@stratechery.com>`,
        'message-headers': JSON.stringify([['Authentication-Results', authHeader]]),
      },
    };
  }

  if (!config.SES_INBOUND_SECRET) {
    throw new Error('SES_INBOUND_SECRET is not set — the request would 401');
  }
  const arn = config.SES_INBOUND_TOPIC_ARN ?? 'arn:aws:sns:local:000000000000:nevarro-inbound';
  const raw = buildRawMime(args, authHeader);

  const verdict = args.failAuth ? 'FAIL' : 'PASS';
  return {
    headers: { 'content-type': 'application/json' },
    body: {
      Type: 'Notification',
      TopicArn: arn,
      Message: JSON.stringify({
        notificationType: 'Received',
        timestamp: new Date().toISOString(),
        content: raw.toString('base64'),
        receipt: {
          recipients: [args.to],
          spfVerdict: { status: verdict },
          dkimVerdict: { status: verdict },
          dmarcVerdict: { status: verdict },
        },
      }),
    },
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const { body, headers } = build(args);

  // SNS can't send custom headers, so the SES credential rides in the URL.
  const token =
    args.provider === 'ses'
      ? `&token=${encodeURIComponent(loadConfig().SES_INBOUND_SECRET ?? '')}`
      : '';
  const url = `${args.url.replace(/\/$/, '')}/api/email/inbound?provider=${args.provider}${token}`;
  // Cloudflare posts raw MIME. Running a Buffer through JSON.stringify would
  // send `{"type":"Buffer","data":[…]}` under a `message/rfc822` content type,
  // and the 400 that came back would have nothing to do with the message.
  const payload = Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body);
  const res = await fetch(url, { method: 'POST', headers, body: payload });
  const text = await res.text();

  console.log(`${args.provider} -> ${url}`);
  console.log(`  recipient: ${args.to}`);
  console.log(`  ${res.status} ${text}`);
  if (!res.ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
