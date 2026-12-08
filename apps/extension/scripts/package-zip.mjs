#!/usr/bin/env node
// Packages apps/extension/dist into apps/extension/nevarro-clipper.zip.
// Assumes `vite build` has already populated dist/.

import { createWriteStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDeflateRaw } from 'node:zlib';
import { Buffer } from 'node:buffer';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const distDir = join(root, 'dist');
const outZip = join(root, 'nevarro-clipper.zip');

if (!existsSync(distDir)) {
  console.error('dist/ not found. Run `pnpm --filter @nevarro/extension build` first.');
  process.exit(1);
}

mkdirSync(dirname(outZip), { recursive: true });

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) return walk(full);
    return [full];
  });
}

const files = walk(distDir).map((f) => ({ abs: f, rel: relative(distDir, f) }));

const localRecords = [];
let offset = 0;
const chunks = [];

async function deflate(buf) {
  return new Promise((resolve, reject) => {
    const z = createDeflateRaw({ level: 9 });
    const parts = [];
    z.on('data', (c) => parts.push(c));
    z.on('error', reject);
    z.on('end', () => resolve(Buffer.concat(parts)));
    z.end(buf);
  });
}

function crc32(buf) {
  let c;
  const table = (crc32.table ||= (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

for (const file of files) {
  const { readFileSync } = await import('node:fs');
  const data = readFileSync(file.abs);
  const deflated = await deflate(data);
  const nameBuf = Buffer.from(file.rel.split('\\').join('/'), 'utf8');

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0, 12);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(deflated.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);

  chunks.push(local, nameBuf, deflated);
  localRecords.push({
    nameBuf,
    crc: crc32(data),
    compressed: deflated.length,
    uncompressed: data.length,
    offset,
  });
  offset += local.length + nameBuf.length + deflated.length;
}

const centralStart = offset;
for (const r of localRecords) {
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(0, 12);
  central.writeUInt16LE(0, 14);
  central.writeUInt32LE(r.crc, 16);
  central.writeUInt32LE(r.compressed, 20);
  central.writeUInt32LE(r.uncompressed, 24);
  central.writeUInt16LE(r.nameBuf.length, 28);
  central.writeUInt16LE(0, 30);
  central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34);
  central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(r.offset, 42);
  chunks.push(central, r.nameBuf);
  offset += central.length + r.nameBuf.length;
}
const centralSize = offset - centralStart;

const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(0, 4);
end.writeUInt16LE(0, 6);
end.writeUInt16LE(localRecords.length, 8);
end.writeUInt16LE(localRecords.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(centralStart, 16);
end.writeUInt16LE(0, 20);
chunks.push(end);

const stream = createWriteStream(outZip);
stream.on('finish', () => {
  console.log(`wrote ${outZip} (${files.length} files)`);
});
stream.end(Buffer.concat(chunks));
