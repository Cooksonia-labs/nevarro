import { describe, expect, it } from 'vitest';
import { isBlockedAddress, isPublicHttpsUrl, type DnsLookup } from '../src/services/url-guard.js';

const publicV4: DnsLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const metadataV4: DnsLookup = async () => [{ address: '169.254.169.254', family: 4 }];
const privateV4: DnsLookup = async () => [{ address: '10.0.0.5', family: 4 }];
const mixed: DnsLookup = async () => [
  { address: '93.184.216.34', family: 4 },
  { address: '127.0.0.1', family: 4 },
];

describe('isBlockedAddress', () => {
  it('blocks loopback, private, link-local, and metadata IPs', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      'fe80::1',
      'fc00::1',
      '::ffff:127.0.0.1', // IPv4-mapped loopback
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it('allows ordinary public IPs', () => {
    for (const ip of [
      '93.184.216.34',
      '8.8.8.8',
      '1.1.1.1',
      '2606:2800:220:1:248:1893:25c8:1946',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('blocks 172.x outside the private 16-31 block boundary correctly', () => {
    expect(isBlockedAddress('172.15.0.1')).toBe(false);
    expect(isBlockedAddress('172.32.0.1')).toBe(false);
    expect(isBlockedAddress('172.20.0.1')).toBe(true);
  });
});

describe('isPublicHttpsUrl', () => {
  it('rejects non-https schemes', async () => {
    expect(await isPublicHttpsUrl('http://example.com/feed', publicV4)).toBe(false);
    expect(await isPublicHttpsUrl('file:///etc/passwd', publicV4)).toBe(false);
    expect(await isPublicHttpsUrl('gopher://example.com', publicV4)).toBe(false);
  });

  it('rejects malformed URLs', async () => {
    expect(await isPublicHttpsUrl('not a url', publicV4)).toBe(false);
    expect(await isPublicHttpsUrl('', publicV4)).toBe(false);
  });

  it('rejects hosts that resolve to internal ranges (SSRF)', async () => {
    expect(await isPublicHttpsUrl('https://metadata.internal/latest', metadataV4)).toBe(false);
    expect(await isPublicHttpsUrl('https://intranet.corp/feed', privateV4)).toBe(false);
    // If ANY resolved address is internal, reject (DNS rebinding defense).
    expect(await isPublicHttpsUrl('https://rebind.example/feed', mixed)).toBe(false);
  });

  it('rejects IP-literal hosts in blocked ranges without DNS', async () => {
    expect(await isPublicHttpsUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(await isPublicHttpsUrl('https://127.0.0.1/feed')).toBe(false);
    expect(await isPublicHttpsUrl('https://[::1]/feed')).toBe(false);
  });

  it('allows a public https host', async () => {
    expect(await isPublicHttpsUrl('https://thediff.co/feed', publicV4)).toBe(true);
  });
});
