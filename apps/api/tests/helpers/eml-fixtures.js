import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emlToPostmarkPayload } from '../../src/services/email/eml-to-payload.js';
import { parsePostmarkInbound } from '../../src/services/email/mime-parser.js';

const FIXTURE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'eml',
);

/**
 * @param {string} name  fixture file name, e.g. 'substack-newsletter.eml'
 * @returns {Promise<Buffer>}
 */
export function loadEmlFixture(name) {
  return readFile(path.join(FIXTURE_DIR, name));
}

/**
 * .eml fixture -> Postmark inbound payload (same transform the dev
 * file-drop stub uses).
 *
 * @param {string} name
 * @returns {Promise<Record<string, unknown>>}
 */
export async function fixtureToPayload(name) {
  return emlToPostmarkPayload(await loadEmlFixture(name));
}

/**
 * .eml fixture -> ParsedEmail (full inbound transform).
 *
 * @param {string} name
 * @returns {Promise<import('../../src/services/email/mime-parser.js').ParsedEmail>}
 */
export async function fixtureToParsedEmail(name) {
  return parsePostmarkInbound(await fixtureToPayload(name));
}
