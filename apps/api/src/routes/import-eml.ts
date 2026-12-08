import type { Prisma, PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { getAccountEmail } from '../services/accounts/account-service.js';
import { emlToPostmarkPayload } from '../services/email/eml-to-payload.js';
import { stripNullBytes } from '../services/email/inbound-intake.js';

/**
 * TEMPORARY tester on-ramp (2026-07-02): `in.nevarroapp.com` has no DNS/MX yet, so
 * nothing can email a Nevarro address. Until Postmark inbound is live, users
 * can upload an `.eml` exported from their mail client and it flows through
 * the exact production ingestion path (raw store → queue → worker → inbox).
 *
 * Delivery is force-rewritten to the uploader's own flimsiAddress — the file's
 * original recipients are discarded, so (a) the "edit the To: header" footgun
 * from docs/RECEIVING-NEWSLETTERS.md disappears and (b) you can't inject mail
 * into someone else's inbox. A leading `Re:`/`Fwd:` is stripped from the
 * subject so a forwarded export isn't penalized by the newsletter detector.
 *
 * Remove once real inbound email works — see followups/temp-eml-import.md.
 */

/** Real newsletters with inline images routinely pass 1 MB; 10 MB is plenty. */
export const MAX_EML_BYTES = 10 * 1024 * 1024;

export interface ImportEmlRoutesOptions {
  prisma: PrismaClient;
  /** Same queue hop the Postmark webhook uses; optional so tests can omit Redis. */
  enqueueIngestion?: (rawInboundEmailId: string) => Promise<void>;
}

export function importEmlRoutes(opts: ImportEmlRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    // Scoped to this plugin's encapsulation context: accept the raw message
    // bytes instead of JSON so the client can POST the File directly.
    app.addContentTypeParser(
      ['message/rfc822', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: MAX_EML_BYTES },
      (_req, body, done) => done(null, body),
    );

    app.post('/import/eml', { bodyLimit: MAX_EML_BYTES }, async (request, reply) => {
      const user = request.requireUser();

      const raw = request.body;
      if (!Buffer.isBuffer(raw) || raw.length === 0) {
        return reply.status(400).send({
          error: 'BadRequest',
          message: 'Send the raw .eml bytes with content-type message/rfc822.',
        });
      }

      let payload: Record<string, unknown>;
      try {
        payload = await emlToPostmarkPayload(raw);
      } catch {
        return reply.status(400).send({
          error: 'BadRequest',
          message: 'Could not parse that file as an email (.eml).',
        });
      }

      // Force delivery to the importer, whatever the file said.
      //
      // This alone is NOT enough under the shipped default `INGEST_MODE=master`,
      // which routes by *sender* and ignores the recipient entirely: the edition
      // becomes one global issue fanned out only to that sender's existing
      // subscribers, so the uploader could not see the thing they just uploaded.
      // The subscription below is what closes that gap.
      const inboundAddress = await getAccountEmail(opts.prisma, user.id);
      if (!inboundAddress) {
        // Every signup path mints one, so this is unreachable in practice —
        // but writing `undefined` into the recipient would silently misroute
        // the import rather than fail it.
        return reply.status(409).send({
          error: 'Conflict',
          message: 'This account has no delivery address.',
        });
      }

      payload.To = inboundAddress;
      payload.ToFull = [{ Email: inboundAddress, Name: '' }];
      payload.CcFull = [];
      payload.BccFull = [];
      // Marks this as an upload so the ingestion worker forces the per-user
      // path instead of master-mode sender routing. Without it the rewrite
      // above is cosmetic: master mode ignores the recipient entirely and
      // fans the edition out to every subscriber of the claimed `From:`.
      payload.NevarroImportedUpload = true;
      payload.Subject = String(payload.Subject ?? '').replace(/^\s*((re|fwd?):\s*)+/i, '');

      // Re-attribute the upload to a PER-USER synthetic sender, keeping only
      // the original display name.
      //
      // `From:` is written by the uploader, and issues hang off senders while
      // inbox membership is derived from a subscription to that sender
      // (`issues-service.listIssues`). Attaching an upload to the *global* row
      // for a real publisher therefore drops it into the inbox of every user
      // subscribed to that publication — so anyone who could register could
      // publish to Stratechery's entire readership under its real name and
      // logo. Neither the recipient rewrite above nor the `suspect` verdict
      // closes that: master mode ignores the recipient, and `suspect` only
      // blocks *minting* a sender, which attaching to an existing one never
      // needed.
      //
      // Same shape web clips and the welcome issue already use, and for the
      // same reason: a per-user sender is the only thing that makes "visible
      // to subscribers of this sender" mean "visible to me".
      const claimed = extractFromEmail(payload);
      const claimedName =
        (payload.FromFull as { Name?: string } | undefined)?.Name?.trim() ||
        claimed?.split('@')[0] ||
        'Imported';
      const syntheticFrom = `import+${user.id}@import.flimsi.local`;
      payload.From = syntheticFrom;
      payload.FromFull = { Email: syntheticFrom, Name: claimedName };

      try {
        const sender = await opts.prisma.newsletterSender.upsert({
          where: { fromEmail: syntheticFrom },
          create: {
            fromEmail: syntheticFrom,
            fromName: claimedName,
            domain: claimed?.split('@')[1] ?? 'import.flimsi.local',
          },
          update: { fromName: claimedName },
          select: { id: true },
        });
        await opts.prisma.subscription.upsert({
          where: { userId_senderId: { userId: user.id, senderId: sender.id } },
          create: { userId: user.id, senderId: sender.id, status: 'ACTIVE' },
          update: { status: 'ACTIVE' },
        });
      } catch (err) {
        request.log.warn({ err, syntheticFrom }, 'import-eml: could not ensure subscription');
      }

      const stored = await opts.prisma.rawInboundEmail.create({
        data: {
          receivedAt: new Date(),
          // Same NUL-byte hazard the webhook intake documents: Postgres refuses
          // NUL bytes in jsonb, and an uploaded .eml is the one payload a user
          // controls byte for byte.
          rawPayload: stripNullBytes(payload) as Prisma.InputJsonValue,
          processedAt: null,
          // Uploaded mail has NO trustworthy sender authentication: the file is
          // written by the uploader, headers and all, so any
          // `Authentication-Results` in it is self-asserted. The spoof guard
          // only runs in `inbound-intake`, which this path deliberately skips —
          // and the worker reads `authVerdict === 'suspect'`, so leaving this
          // NULL made a missing verdict the *strongest* state rather than the
          // weakest. That let any registered user upload an .eml claiming
          // `From:` a real publisher and, under master-mode routing, have it
          // minted onto that sender and fanned out to every one of its
          // subscribers. Pinning `suspect` restores every downstream
          // "cannot mint trust" guard: no sender creation, no subscription
          // promotion.
          authVerdict: 'suspect',
        },
        select: { id: true },
      });

      if (opts.enqueueIngestion) {
        try {
          await opts.enqueueIngestion(stored.id);
        } catch (err) {
          request.log.error(
            { err, rawInboundEmailId: stored.id },
            'failed to enqueue imported eml for ingestion',
          );
        }
      }

      return reply.status(202).send({ queued: true });
    });
  };
}

/** Best-effort sender address out of a Postmark-shaped payload. */
function extractFromEmail(payload: Record<string, unknown>): string | null {
  const fromFull = payload.FromFull as { Email?: string } | undefined;
  const candidate = fromFull?.Email ?? (typeof payload.From === 'string' ? payload.From : null);
  if (!candidate) return null;
  const match = /<([^>]+)>/.exec(candidate);
  const email = (match?.[1] ?? candidate).trim().toLowerCase();
  return email.includes('@') ? email : null;
}
