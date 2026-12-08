import './load-env.js'; // must be first: populate process.env from .env (dev)
import { assertProductionReady, loadConfig } from './config.js';
import { buildServer } from './server.js';
import { startMemoryReporter } from './utils/memory-report.js';

async function main(): Promise<void> {
  const config = loadConfig();
  assertProductionReady(config);
  const app = await buildServer({ config });

  const stopMemoryReporter = startMemoryReporter(app.log, config.MEMORY_REPORT_INTERVAL_MS);

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutdown signal received');
    try {
      stopMemoryReporter();
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const address = await app.listen({ port: config.PORT, host: '0.0.0.0' });
    app.log.info({ address }, 'api listening');
  } catch (err) {
    app.log.error({ err }, 'failed to start');
    process.exit(1);
  }

  if (config.NODE_ENV === 'development') {
    const { startEmlWatcher } = await import('./dev/eml-watcher.js');
    startEmlWatcher({
      logger: app.log,
      port: config.PORT,
      token: config.POSTMARK_INBOUND_SECRET,
    });
  }
}

void main();
