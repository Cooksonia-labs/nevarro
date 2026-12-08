/**
 * Build BullMQ ConnectionOptions from a REDIS_URL. Shared by the worker
 * entrypoint and the API server (which produces ingestion jobs).
 *
 * Two things this has to get right that a naive host/port parse does not:
 *
 *  - **TLS.** A `rediss://` URL means the connection must be encrypted. Reading
 *    only host/port/user/pass silently dropped that and connected in plaintext —
 *    or, against a TLS-only provider, simply failed to connect.
 *  - **IPv6.** Railway's private networking (`*.railway.internal`) resolves
 *    AAAA-only, and ioredis defaults to an IPv4 lookup. `family: 0` lets the
 *    resolver pick whichever the host actually has, so this works on both.
 *
 * @param {string} redisUrl
 * @returns {import('bullmq').ConnectionOptions}
 */
export function redisConnectionOptions(redisUrl) {
  const url = new URL(redisUrl);
  const secure = url.protocol === 'rediss:';
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.username ? { username: url.username } : {}),
    ...(url.password ? { password: url.password } : {}),
    // 0 = "either", rather than ioredis's IPv4-only default.
    family: 0,
    ...(secure ? { tls: { servername: url.hostname } } : {}),
  };
}
