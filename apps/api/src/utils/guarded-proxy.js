import { createServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import { request as undiciRequest } from 'undici';
import { createGuardedLookup, guardedAgent, isForbiddenHost, NetGuardError } from './net-guard.js';

/**
 * A loopback HTTP proxy that applies the outbound guard to everything a
 * headless browser does.
 *
 * The signup solver, the browser signup path and the Playwright unsubscriber
 * drive a real Chromium. `assertPublicUrl` only ever saw the *first* URL; after
 * that Chromium followed redirects, loaded iframes and sub-resources, and
 * submitted forms with its own DNS — so a third-party page could point the
 * browser at `169.254.169.254` or anything else the worker container can reach
 * (SECURITY-REVIEW F-27, browser half).
 *
 * Launching Chromium with this proxy, and with loopback NOT bypassed, means the
 * browser resolves nothing itself: every request arrives here as a hostname,
 * and this process resolves it through the same guarded lookup the HTTP paths
 * use and connects only to the address it approved.
 *
 *  - `CONNECT host:port` (HTTPS, WSS): tunnel to the approved address. TLS is
 *    end to end between Chromium and the site; we never see the plaintext.
 *  - Absolute-form `GET http://…` (plain HTTP): forwarded with `guardedAgent`.
 *
 * Refusals answer 403 and are counted, so a test (or a log line) can see them.
 */

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * @param {{
 *   resolve?: Parameters<typeof createGuardedLookup>[0];
 *   lookup?: ReturnType<typeof createGuardedLookup>;
 *   agent?: import('undici').Dispatcher;
 * }} [opts] `lookup` and `agent` replace the guard outright and exist only so a
 *   test can prove the proxy forwards when nothing refuses.
 * @returns {Promise<{ url: string; port: number; refused: () => number; close: () => Promise<void> }>}
 */
export async function startGuardedProxy(opts = {}) {
  const lookup = opts.lookup ?? createGuardedLookup(opts.resolve);
  const agent = opts.agent ?? guardedAgent;
  let refusedCount = 0;

  const server = createServer(async (req, res) => {
    let target;
    try {
      target = new URL(req.url ?? '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (target.protocol !== 'http:' || isForbiddenHost(target.hostname)) {
      refusedCount++;
      res.writeHead(403).end();
      return;
    }
    /** @type {Record<string, string | string[]>} */
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined && !HOP_BY_HOP.has(name.toLowerCase())) headers[name] = value;
    }
    try {
      const upstream = await undiciRequest(target, {
        method: /** @type {any} */ (req.method ?? 'GET'),
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req,
        dispatcher: agent,
      });
      /** @type {Record<string, string | string[]>} */
      const outHeaders = {};
      for (const [name, value] of Object.entries(upstream.headers)) {
        if (value !== undefined && !HOP_BY_HOP.has(name.toLowerCase())) outHeaders[name] = value;
      }
      res.writeHead(upstream.statusCode, outHeaders);
      for await (const chunk of upstream.body) res.write(chunk);
      res.end();
    } catch (err) {
      if (err instanceof NetGuardError || /** @type {any} */ (err)?.code === 'ENETGUARD')
        refusedCount++;
      if (!res.headersSent) res.writeHead(err instanceof NetGuardError ? 403 : 502);
      res.end();
    }
  });

  server.on('connect', (req, clientSocket, head) => {
    const [hostname, portText] = splitHostPort(req.url ?? '');
    const port = Number(portText);
    if (
      !hostname ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      isForbiddenHost(hostname)
    ) {
      refusedCount++;
      clientSocket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = netConnect({ host: hostname, port, lookup });
    sockets.add(upstream);
    upstream.once('close', () => sockets.delete(upstream));
    upstream.once('connect', () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.once('error', (err) => {
      if (/** @type {any} */ (err)?.code === 'ENETGUARD') refusedCount++;
      clientSocket.end(
        /** @type {any} */ (err)?.code === 'ENETGUARD'
          ? 'HTTP/1.1 403 Forbidden\r\n\r\n'
          : 'HTTP/1.1 502 Bad Gateway\r\n\r\n',
      );
    });
    clientSocket.once('error', () => upstream.destroy());
  });

  /** Every socket, tunnels included, so `close()` cannot hang on a live one. */
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  server.unref();
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    url: `http://127.0.0.1:${address.port}`,
    port: address.port,
    refused: () => refusedCount,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve(undefined));
      }),
  };
}

/** @param {string} authority `host:port`, `[v6]:port` */
function splitHostPort(authority) {
  const v6 = /^\[([^\]]+)\]:(\d+)$/.exec(authority);
  if (v6) return [v6[1], v6[2]];
  const idx = authority.lastIndexOf(':');
  if (idx <= 0) return [authority, ''];
  return [authority.slice(0, idx), authority.slice(idx + 1)];
}

/** @type {Promise<Awaited<ReturnType<typeof startGuardedProxy>>> | null} */
let shared = null;

/**
 * Chromium launch options that force every request through the guarded proxy.
 *
 * `bypass: '<-loopback>'` is load-bearing: Chromium bypasses proxies for
 * loopback by default, which would let a page reach `127.0.0.1` directly.
 * WebRTC is limited to proxied traffic so a page cannot probe internal hosts
 * over UDP either.
 *
 * The proxy is started once per process and reused; it is unref'd so it never
 * keeps a worker alive.
 */
export async function guardedChromiumLaunchOptions() {
  shared ??= startGuardedProxy();
  const proxy = await shared;
  return {
    headless: true,
    proxy: { server: proxy.url, bypass: '<-loopback>' },
    args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  };
}
