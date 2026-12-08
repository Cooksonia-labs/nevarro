/**
 * Generate the session-signing key pair (SECURITY-REVIEW F-8).
 *
 *   pnpm --filter @nevarro/api jwt-keygen
 *
 * Prints a P-256 private key for the API and worker (`JWT_SIGNING_KEY`) and its
 * public half for the search service (`JWT_PUBLIC_KEY`), each also as a single
 * `\n`-escaped line for env files and dashboards that take one line. Nothing is
 * written to disk. The private key belongs only where sessions are signed: the
 * whole point is that the search service never holds it.
 */
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const oneLine = (pem: string) => pem.trim().replace(/\n/g, '\\n');

process.stdout.write(
  [
    '# API + worker only. Never give this to the search service.',
    `JWT_SIGNING_KEY="${oneLine(privatePem)}"`,
    '',
    '# Search service. Verifies sessions; cannot sign them.',
    `JWT_PUBLIC_KEY="${oneLine(publicPem)}"`,
    '',
  ].join('\n'),
);
