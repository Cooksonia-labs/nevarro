import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect as netConnect, type AddressInfo, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startGuardedProxy } from '../src/utils/guarded-proxy.js';
import {
  createGuardedAgent,
  fetchPublicUrl,
  isForbiddenAddress,
  isForbiddenHost,
  NetGuardError,
} from '../src/utils/net-guard.js';

/**
 * SECURITY-REVIEW F-27: the guard checked one resolution and connected with
 * another. These tests reproduce the attack against the shipped guard.
 *
 * A server on 127.0.0.1 stands in for an internal service. A fake resolver
 * stands in for an attacker's short-TTL DNS record. Every refusal is paired
 * with a positive control that shows the same harness *does* reach the server
 * when nothing refuses — otherwise "zero hits" could just mean a broken harness.
 */

let internal: Server;
let internalPort = 0;
let hits: string[] = [];

beforeAll(async () => {
  internal = createServer((req, res) => {
    hits.push(req.url ?? '');
    res.end('INTERNAL-SERVICE-RESPONSE-BODY');
  });
  await new Promise<void>((resolve) => internal.listen(0, '127.0.0.1', resolve));
  internalPort = (internal.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => internal.close(resolve));
});

beforeEach(() => {
  hits = [];
});

type Answer = { address: string; family: number };
/** A callback-style resolver that always answers `answers`. */
const resolverAnswering =
  (answers: Answer[]) =>
  (_host: string, _opts: object, cb: (err: Error | null, a: Answer[]) => void) =>
    cb(null, answers);

const LOOPBACK: Answer[] = [{ address: '127.0.0.1', family: 4 }];

/** An unguarded `dns.lookup` stand-in, honouring `all` the way Node calls it. */
type LookupCallback = (err: Error | null, ...result: unknown[]) => void;
const plainLookup = ((_host: string, opts: { all?: boolean } | undefined, cb: LookupCallback) =>
  opts?.all ? cb(null, LOOPBACK) : cb(null, '127.0.0.1', 4)) as unknown as LookupFunction;
const PUBLIC_PREFLIGHT = async () => [{ address: '93.184.216.34', family: 4 }];

describe('isForbiddenAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1', // the same address, hex form
    '::ffff:a9fe:a9fe', // 169.254.169.254, hex form
    '64:ff9b::7f00:1', // NAT64 of 127.0.0.1
    '2002:7f00:1::', // 6to4 of 127.0.0.1
    '2001:db8::1',
  ])('refuses %s', (ip) => {
    expect(isForbiddenAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '93.184.216.34', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s',
    (ip) => {
      expect(isForbiddenAddress(ip)).toBe(false);
    },
  );

  it('refuses internal-looking hostnames', () => {
    for (const host of [
      'localhost',
      'api.localhost',
      'db.internal',
      'printer.local',
      'LOCALHOST.',
    ]) {
      expect(isForbiddenHost(host)).toBe(true);
    }
    expect(isForbiddenHost('example.com')).toBe(false);
  });
});

describe('guarded connections (F-27)', () => {
  it('control: an unguarded fetch through the same resolver reaches the internal service', async () => {
    const plain = new Agent({
      connect: { lookup: plainLookup },
    });
    const res = await undiciFetch(`http://rebind.test:${internalPort}/internal`, {
      dispatcher: plain,
    });
    expect(await res.text()).toBe('INTERNAL-SERVICE-RESPONSE-BODY');
    expect(hits).toEqual(['/internal']);
    await plain.close();
  });

  it('refuses a name that passed the pre-flight but resolves private at connect time', async () => {
    const agent = createGuardedAgent({ resolve: resolverAnswering(LOOPBACK) });
    await expect(
      fetchPublicUrl(`http://rebind.test:${internalPort}/internal`, {
        // The pre-flight sees a public answer, exactly as the attack needs…
        lookup: PUBLIC_PREFLIGHT as never,
        // …and the real connection goes through the guarded agent.
        fetchImpl: ((url: string, init: RequestInit) =>
          undiciFetch(url, { ...(init as object), dispatcher: agent })) as never,
      }),
    ).rejects.toThrow();
    expect(hits).toEqual([]);
    await agent.close();
  });

  it('refuses a literal private IP even though it never touches DNS', async () => {
    const agent = createGuardedAgent({ resolve: resolverAnswering(LOOPBACK) });
    await expect(
      undiciFetch(`http://127.0.0.1:${internalPort}/internal`, { dispatcher: agent }),
    ).rejects.toThrow();
    expect(hits).toEqual([]);
    await agent.close();
  });

  it('refuses when any answer in a mixed set is private', async () => {
    const agent = createGuardedAgent({
      resolve: resolverAnswering([{ address: '93.184.216.34', family: 4 }, ...LOOPBACK]),
    });
    await expect(
      undiciFetch(`http://mixed.test:${internalPort}/internal`, { dispatcher: agent }),
    ).rejects.toThrow();
    expect(hits).toEqual([]);
    await agent.close();
  });
});

/** Send a raw CONNECT through the proxy and return the status line. */
function connectThrough(proxyPort: number, authority: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(proxyPort, '127.0.0.1', () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    let buf = '';
    let answered = false;
    socket.on('data', (chunk) => {
      if (answered) return;
      buf += chunk.toString();
      if (buf.includes('\r\n\r\n')) {
        answered = true;
        const status = buf.split('\r\n')[0] ?? '';
        if (status.includes(' 200 ')) {
          // Speak plain HTTP through the tunnel to prove it reaches the target.
          socket.write(`GET /tunnelled HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
          socket.once('end', () => resolve(status));
          socket.resume();
        } else {
          socket.destroy();
          resolve(status);
        }
      }
    });
    socket.on('error', reject);
  });
}

/** Send an absolute-form GET through the proxy and return the status code. */
function getThrough(proxyPort: number, target: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: proxyPort, method: 'GET', path: target },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('guarded browser proxy (F-27, browser half)', () => {
  it('control: the proxy tunnels and forwards when nothing refuses', async () => {
    const proxy = await startGuardedProxy({
      lookup: plainLookup as never,
      agent: new Agent({
        connect: { lookup: plainLookup },
      }),
    });
    expect(await connectThrough(proxy.port, `rebind.test:${internalPort}`)).toContain(' 200 ');
    expect(await getThrough(proxy.port, `http://rebind.test:${internalPort}/forwarded`)).toBe(200);
    expect(hits).toEqual(['/tunnelled', '/forwarded']);
    await proxy.close();
  });

  it('refuses a CONNECT tunnel to a name that resolves private', async () => {
    const proxy = await startGuardedProxy({ resolve: resolverAnswering(LOOPBACK) });
    expect(await connectThrough(proxy.port, `rebind.test:${internalPort}`)).toContain(' 403 ');
    expect(hits).toEqual([]);
    expect(proxy.refused()).toBe(1);
    await proxy.close();
  });

  it('refuses CONNECT and plain HTTP to literal private addresses', async () => {
    const proxy = await startGuardedProxy({ resolve: resolverAnswering(LOOPBACK) });
    expect(await connectThrough(proxy.port, `127.0.0.1:${internalPort}`)).toContain(' 403 ');
    expect(await getThrough(proxy.port, `http://127.0.0.1:${internalPort}/x`)).toBe(403);
    expect(await getThrough(proxy.port, `http://169.254.169.254/latest/meta-data/`)).toBe(403);
    expect(hits).toEqual([]);
    await proxy.close();
  });

  it('refuses plain HTTP to a name that resolves private', async () => {
    const proxy = await startGuardedProxy({
      resolve: resolverAnswering(LOOPBACK),
      agent: createGuardedAgent({ resolve: resolverAnswering(LOOPBACK) }),
    });
    expect(await getThrough(proxy.port, `http://rebind.test:${internalPort}/x`)).toBe(403);
    expect(hits).toEqual([]);
    await proxy.close();
  });
});

it('NetGuardError carries a code socket callers can recognise', () => {
  expect(new NetGuardError().code).toBe('ENETGUARD');
});
