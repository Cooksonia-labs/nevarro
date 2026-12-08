import { mkdirSync } from 'node:fs';
import { mkdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import chokidar from 'chokidar';
import { emlToPostmarkPayload } from '../services/email/eml-to-payload.js';

const DEFAULT_DROP_DIR = path.resolve(process.cwd(), '../../dev/eml-drop');

/**
 * Local-dev stand-in for Postmark's inbound delivery: watches a drop folder
 * for .eml files and POSTs each one to the local inbound webhook with the
 * same payload shape and auth header Postmark would use. Processed files
 * move to `processed/` so a re-run never double-ingests.
 *
 * Hard-guarded to NODE_ENV=development — never runs in production or test.
 *
 * @param {object} opts
 * @param {{ info: Function, warn: Function, error: Function }} opts.logger
 * @param {number} opts.port            local API port to POST to
 * @param {string} opts.token           POSTMARK_INBOUND_SECRET for the auth header
 * @param {string} [opts.dropDir]       override of the watched directory
 * @param {typeof fetch} [opts.fetchImpl]
 * @returns {import('chokidar').FSWatcher | null}
 */
export function startEmlWatcher({ logger, port, token, dropDir, fetchImpl }) {
  if (process.env.NODE_ENV !== 'development') return null;

  const dir = dropDir ?? DEFAULT_DROP_DIR;
  const processedDir = path.join(dir, 'processed');
  const doFetch = fetchImpl ?? fetch;
  const webhookUrl = `http://localhost:${port}/webhooks/postmark/inbound`;

  // Ensure the drop folder exists before watching it. chokidar pointed at a
  // missing directory silently watches nothing, so on a fresh checkout (where
  // dev/eml-drop/ is gitignored and absent) dropped .eml files were never
  // ingested. Creating it up front makes local inbound mail work out of the box.
  mkdirSync(dir, { recursive: true });

  const watcher = chokidar.watch(dir, {
    depth: 0,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
  });

  watcher.on('add', (filePath) => {
    if (path.extname(filePath).toLowerCase() !== '.eml') return;
    void (async () => {
      try {
        const raw = await readFile(filePath);
        const payload = await emlToPostmarkPayload(raw);
        const response = await doFetch(webhookUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-postmark-webhook-token': token,
          },
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          logger.warn(
            { filePath, status: response.status },
            'eml-watcher: webhook rejected payload',
          );
          return;
        }
        await mkdir(processedDir, { recursive: true });
        await rename(filePath, path.join(processedDir, path.basename(filePath)));
        logger.info({ filePath, subject: payload.Subject }, 'eml-watcher: ingested');
      } catch (err) {
        logger.error({ err, filePath }, 'eml-watcher: failed to ingest');
      }
    })();
  });

  logger.info({ dir, webhookUrl }, 'eml-watcher: watching for .eml drops');
  return watcher;
}
