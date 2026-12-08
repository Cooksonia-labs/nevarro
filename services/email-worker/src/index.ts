/**
 * Nevarro inbound email worker.
 *
 *   incoming email → Cloudflare Email Routing → email() → API → account → stored
 *
 * This worker is the transport leg only. It hands the raw RFC 5322 message and
 * its SMTP envelope to `POST /api/email/inbound`, which already owns every
 * decision that follows: which account the mail belongs to, whether the sender
 * is spoofed, and how the edition is stored. That endpoint is provider-agnostic
 * by design (Postmark, Mailgun, SES today), so Cloudflare is a fourth provider
 * rather than a second ingestion path.
 *
 * **The worker deliberately does not resolve accounts.** Two reasons, and the
 * second is the load-bearing one:
 *
 *  1. It has no route to Postgres, so any lookup would be an extra API round
 *     trip that the relay POST is about to make anyway.
 *  2. The API's shipped default is `INGEST_MODE=master`: editions land on ONE
 *     shared address and route by *sender*, with no per-user token in the
 *     recipient at all. A worker that only accepted `u-XXXXXXXX@…` would drop
 *     every message under the default configuration. Relaying whatever Email
 *     Routing was configured to send here keeps this worker correct under both
 *     `master` and the legacy `forwarding` mode, with no redeploy when the
 *     mode changes.
 *
 * The same reasoning rules out filtering on recipient domain — accounts created
 * before the Nevarro rename still hold `@in.flimsi.app` addresses, and the API
 * resolves against the stored address precisely so that a domain allowlist
 * never becomes a delivery cliff.
 */

import { addressDomain, extractAddressToken } from './address';

/** Cloudflare will not deliver an inbound message larger than this. */
const DEFAULT_MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const DEFAULT_RELAY_TIMEOUT_MS = 15_000;

/**
 * Statuses that mean "this message will never be deliverable", and so earn a
 * permanent SMTP rejection.
 *
 * The set is deliberately tiny. Every other failure — including 400, 401 and
 * 500 — throws instead, which fails the SMTP transaction temporarily and leaves
 * the message queued on the sender's MTA to be retried. A bad token or a
 * mis-shaped payload is *our* bug, and bouncing a newsletter because of our bug
 * loses an edition permanently; making the sender retry costs nothing but time.
 */
const PERMANENT_REJECT_STATUSES = new Set([404, 410]);

interface RelayOutcome {
  status: number;
  body: string;
}

function relayUrl(env: Env): string {
  const base = env.NEVARRO_API_BASE.replace(/\/+$/, '');
  return `${base}/api/email/inbound?provider=cloudflare`;
}

async function relay(
  raw: ArrayBuffer,
  message: ForwardableEmailMessage,
  env: Env,
): Promise<RelayOutcome> {
  const response = await fetch(relayUrl(env), {
    method: 'POST',
    headers: {
      // The credential is a header, never a body field: the body here is
      // attacker-authored MIME, and an identifier the caller can type is
      // not a credential. This mirrors the Postmark adapter's contract.
      'x-nevarro-inbound-token': env.INBOUND_TOKEN,
      'content-type': 'message/rfc822',
      // The SMTP envelope, which the MIME body does not reliably carry.
      // `RCPT TO` is the only trustworthy routing target — `To:` may be a
      // list address, a bcc may omit it entirely, and a per-source alias
      // (`u-XXXX+stratechery@…`) only ever appears here.
      //
      // Sent verbatim, tag included: stripping `+tag` would destroy the
      // per-source alias the API wants to record.
      'x-nevarro-envelope-to': message.to,
      'x-nevarro-envelope-from': message.from,
    },
    body: raw,
    signal: AbortSignal.timeout(env.RELAY_TIMEOUT_MS ?? DEFAULT_RELAY_TIMEOUT_MS),
  });

  // Read the body so a failure logs something diagnosable, but never let a
  // huge or hung response body turn into the failure itself.
  let body: string;
  try {
    body = (await response.text()).slice(0, 512);
  } catch {
    body = '<unreadable>';
  }

  return { status: response.status, body };
}

export default {
  async email(message, env, _ctx): Promise<void> {
    const maxBytes = env.MAX_MESSAGE_BYTES ?? DEFAULT_MAX_MESSAGE_BYTES;

    // Log the token, not the address: the token identifies an account
    // without putting a subscriber's mailbox in a log line. Null is normal
    // under master ingestion — see `extractAddressToken`.
    const context = {
      token: extractAddressToken(message.to),
      senderDomain: addressDomain(message.from),
      bytes: message.rawSize,
    };

    if (message.rawSize > maxBytes) {
      // Permanent by nature: the same message will be the same size on
      // every retry, so a temporary failure would just loop until the
      // sender gave up and bounced it anyway.
      console.log({ msg: 'inbound rejected: too large', ...context, maxBytes });
      message.setReject(`Message exceeds ${maxBytes} bytes`);
      return;
    }

    const raw = await new Response(message.raw).arrayBuffer();

    let outcome: RelayOutcome;
    try {
      outcome = await relay(raw, message, env);
    } catch (cause) {
      // Network failure, DNS failure, or the timeout above. Throwing fails
      // the SMTP transaction temporarily; the sending MTA holds the message
      // and retries, which is the whole reason not to swallow this.
      console.log({ msg: 'inbound relay error', ...context, error: String(cause) });
      throw new Error('Inbound relay failed; message left for retry', { cause });
    }

    if (outcome.status >= 200 && outcome.status < 300) {
      console.log({ msg: 'inbound relayed', ...context, status: outcome.status });
      return;
    }

    if (PERMANENT_REJECT_STATUSES.has(outcome.status)) {
      console.log({ msg: 'inbound rejected by API', ...context, status: outcome.status });
      message.setReject('Recipient address is not deliverable');
      return;
    }

    console.log({
      msg: 'inbound relay rejected; leaving for retry',
      ...context,
      status: outcome.status,
      body: outcome.body,
    });
    throw new Error(`Inbound relay returned ${outcome.status}`);
  },

  /**
   * Health only. Mail never arrives over HTTP — `email()` is the real entry
   * point — but a deployed Worker with no fetch handler is awkward to probe,
   * and confirming which API base a deploy is pointed at has already been the
   * first question every time inbound looks broken.
   */
  async fetch(request, env, _ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== '/health') {
      return new Response('Not Found', { status: 404 });
    }
    return Response.json({
      status: 'ok',
      // Base URL only. Never the token.
      apiBase: env.NEVARRO_API_BASE,
      tokenConfigured: Boolean(env.INBOUND_TOKEN),
    });
  },
} satisfies ExportedHandler<Env>;
