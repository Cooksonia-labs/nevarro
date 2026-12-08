import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { CheckPublisherClaimBody, StartPublisherClaimBody } from '../schemas/publisher-claim.js';
import { checkClaim, startClaim } from '../services/publisher-claim/claim-service.js';
import type { TxtResolver } from '../services/publisher-claim/verify.js';
import { CHALLENGE_SUBDOMAIN, TOKEN_PREFIX } from '../services/publisher-claim/verify.js';
import { createFixedWindowLimiter, type FixedWindowLimiter } from '../utils/fixed-window.js';

export interface PublisherClaimRoutesOptions {
  prisma: PrismaClient;
  /** Injectable so tests never touch the network and production uses real DNS. */
  resolveTxt?: TxtResolver;
  limiter?: FixedWindowLimiter;
}

/**
 * Proving control of a domain, over HTTP.
 *
 * **Unauthenticated, like the opt-out beside it.** The person who needs this is a
 * publisher who has never heard of us and has just found a page about their
 * business; requiring an account to prove they own their own domain would be the
 * same mistake as requiring one to be removed.
 *
 * The security lives in `services/publisher-claim/` and is tested there. What
 * this file is responsible for is not undoing it:
 *
 * **No `publication` field crosses this boundary.** A claim is over a DOMAIN.
 * There is no request shape here that names somebody else's page, which is what
 * makes "A cannot claim B's page" structural rather than a check that has to
 * run. Do not add one as a convenience for the UI — resolve the slug to a domain
 * on the client, where the catalog already lives.
 *
 * **Responses do not distinguish "no such claim" from "not yours".** Both return
 * the same body. A different answer for a token that exists would turn this into
 * an oracle for guessing them.
 */
export function publisherClaimRoutes(opts: PublisherClaimRoutesOptions): FastifyPluginAsync {
  /**
   * Per-IP burst control on an unauthenticated write that also makes OUTBOUND DNS
   * queries. Both halves matter: without it an abuser needs no account to fill the
   * table, and `/publisher-claims/check` would be a free DNS-lookup amplifier
   * pointed at whatever domain they like.
   *
   * Ten an hour. A real publisher starts one claim and checks it a few times
   * while the record propagates; ten covers that with room and is nowhere near
   * enough to be useful as an amplifier.
   */
  const limiter = opts.limiter ?? createFixedWindowLimiter(10, 60 * 60);

  return async (app) => {
    /**
     * Issue a token for a domain.
     *
     * Returns the same 202 whether or not the domain looked usable. A publisher
     * who mistypes gets told by the verification failing, not by this endpoint
     * confirming which strings we accept.
     */
    app.post('/publisher-claims', async (request, reply) => {
      if (!limiter.allow(request.ip)) {
        return reply.code(429).send({ error: 'too_many_requests' });
      }
      const body = StartPublisherClaimBody.parse(request.body);
      const started = await startClaim(
        { prisma: opts.prisma, ...(opts.resolveTxt ? { resolveTxt: opts.resolveTxt } : {}) },
        body,
      );

      if (!started) {
        // Not a domain, or an EMAIL claim whose address is not at it. Deliberately
        // indistinguishable from the success shape minus the instructions.
        return reply.code(202).send({ status: 'pending' });
      }

      // The token goes to the caller ONCE, here. It is never returned by any read
      // path and never written to the audit log.
      return reply.code(202).send({
        status: 'pending',
        domain: started.domain,
        method: started.method,
        expiresAt: started.expiresAt.toISOString(),
        instructions:
          started.method === 'DNS_TXT'
            ? {
                recordType: 'TXT',
                recordName: `${CHALLENGE_SUBDOMAIN}.${started.domain}`,
                recordValue: `${TOKEN_PREFIX}${started.token}`,
                alsoAccepted: `a TXT record with the same value on ${started.domain} itself`,
              }
            : { sentTo: body.email, token: started.token },
      });
    });

    /**
     * Check the evidence and settle the claim.
     *
     * Keyed on the token alone — not a claim id and not a domain, both of which
     * are guessable or enumerable, and either of which would let someone drive
     * verification of a claim that is not theirs.
     */
    app.post('/publisher-claims/check', async (request, reply) => {
      if (!limiter.allow(request.ip)) {
        return reply.code(429).send({ error: 'too_many_requests' });
      }
      const { token } = CheckPublisherClaimBody.parse(request.body);
      const outcome = await checkClaim(
        { prisma: opts.prisma, ...(opts.resolveTxt ? { resolveTxt: opts.resolveTxt } : {}) },
        token,
      );

      if (outcome === 'VERIFIED') return reply.code(200).send({ status: 'verified' });

      // Everything else is one shape. NOT_FOUND and REVOKED especially must not
      // be distinguishable: the first tells an attacker a token is real, and the
      // second tells them a domain was claimed and then taken away, which is
      // exactly the domain worth attacking next.
      return reply.code(409).send({ status: 'unverified' });
    });
  };
}
