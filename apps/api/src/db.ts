import { PrismaClient, type Prisma } from '@prisma/client';
import type { Logger } from 'pino';

declare global {
  var __nevarroPrisma: PrismaClient | undefined;
}

export interface CreateDbOptions {
  databaseUrl?: string;
  logger?: Logger;
}

export function createPrismaClient(opts: CreateDbOptions = {}): PrismaClient {
  const datasourceUrl = opts.databaseUrl ?? process.env.DATABASE_URL;

  const log: Prisma.PrismaClientOptions['log'] = [
    { level: 'query', emit: 'event' },
    { level: 'info', emit: 'event' },
    { level: 'warn', emit: 'event' },
    { level: 'error', emit: 'event' },
  ];

  const client = new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
    log,
  });

  if (opts.logger) {
    const log = opts.logger;
    client.$on('query', (e) => {
      log.debug({ query: e.query, params: e.params, duration: e.duration }, 'prisma query');
    });
    client.$on('info', (e) => log.info({ target: e.target }, e.message));
    client.$on('warn', (e) => log.warn({ target: e.target }, e.message));
    client.$on('error', (e) => log.error({ target: e.target }, e.message));
  }

  return client;
}

export function getPrisma(opts: CreateDbOptions = {}): PrismaClient {
  if (process.env.NODE_ENV === 'production') {
    return createPrismaClient(opts);
  }
  globalThis.__nevarroPrisma ??= createPrismaClient(opts);
  return globalThis.__nevarroPrisma;
}
