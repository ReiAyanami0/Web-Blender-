#!/usr/bin/env node
// Extracts a Signed Web Bundle (.swbn, the Isolated Web App package format used by
// the HeyPuter/blender-wasm "chromeOS-build" release) into a plain static site.
//
//   node tools/extract-swbn.mjs <bundle.swbn> [outDir=site] [--raw]
//
// Unless --raw is given, the extracted site is then adapted for the open web
// (see web-patch.mjs).
//
// No dependencies: the bundle is CBOR, decoded here with the few types it uses.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptForWeb } from './web-patch.mjs';

const WBN_MAGIC = Buffer.from('🌐📦');

/** Decodes one CBOR item at `pos`; returns [value, nextPos]. Byte strings stay Buffers. */
function decode(buf, pos) {
  const ib = buf[pos++];
  if (ib === undefined) throw new Error('truncated CBOR');
  const major = ib >> 5;
  const info = ib & 31;
  let n;
  if (info < 24) n = info;
  else if (info === 24) { n = buf.readUInt8(pos); pos += 1; }
  else if (info === 25) { n = buf.readUInt16BE(pos); pos += 2; }
  else if (info === 26) { n = buf.readUInt32BE(pos); pos += 4; }
  else if (info === 27) { n = Number(buf.readBigUInt64BE(pos)); pos += 8; }
  else throw new Error(`unsupported CBOR length encoding ${info}`);
  switch (major) {
    case 0: return [n, pos];
    case 2: return [buf.subarray(pos, pos + n), pos + n];
    case 3: return [buf.toString('utf8', pos, pos + n), pos + n];
    case 4: {
      const arr = [];
      for (let i = 0; i < n; i++) { let v; [v, pos] = decode(buf, pos); arr.push(v); }
      return [arr, pos];
    }
    case 5: {
      const map = new Map();
      for (let i = 0; i < n; i++) {
        let k, v;
        [k, pos] = decode(buf, pos);
        [v, pos] = decode(buf, pos);
        map.set(Buffer.isBuffer(k) ? k.toString('utf8') : k, v);
      }
      return [map, pos];
    }
    default: throw new Error(`unsupported CBOR major type ${major}`);
  }
}

/** Skips the header of the CBOR array at `pos` (not its items); returns the position of its first item. */
function skipArrayHead(buf, pos) {
  const ib = buf[pos];
  if (ib >> 5 !== 4) throw new Error('not a web bundle (sections are not an array)');
  const info = ib & 31;
  return pos + 1 + ({ 24: 1, 25: 2, 26: 4, 27: 8 }[info] ?? 0);
}

/** URL inside the bundle → path relative to the site root ("/" → "index.html"). */
function urlToPath(url) {
  const path = new URL(url).pathname.replace(/^\/+/, '');
  if (path === '' || path.endsWith('/')) return path + 'index.html';
  return decodeURIComponent(path);
}

/**
 * Parses a Signed Web Bundle (or a bare web bundle).
 * @param {Buffer} buf
 * @returns {Map<string, Buffer>} site-relative path → response body
 */
export function parseBundle(buf) {
  let pos = 0;
  // A signed bundle starts with an integrity block (a CBOR array of 4 items);
  // the web bundle itself is the CBOR array of 5 that follows it.
  if (buf[0] === 0x84) {
    try { [, pos] = decode(buf, 0); } catch { pos = 0; }
  }
  if (buf[pos] !== 0x85) throw new Error('not a web bundle (missing bundle header)');
  let magic, sectionLengthsBytes;
  pos += 1;
  [magic, pos] = decode(buf, pos);
  if (!Buffer.isBuffer(magic) || !magic.equals(WBN_MAGIC)) throw new Error('not a web bundle (bad magic)');
  [, pos] = decode(buf, pos); // version
  [sectionLengthsBytes, pos] = decode(buf, pos);
  const [sectionLengths] = decode(sectionLengthsBytes, 0);
  pos = skipArrayHead(buf, pos); // the sections array itself; its items are located via sectionLengths
  const sections = {};
  for (let i = 0; i < sectionLengths.length; i += 2) {
    sections[sectionLengths[i]] = pos;
    pos += sectionLengths[i + 1];
  }
  if (sections.index === undefined || sections.responses === undefined) {
    throw new Error('not a web bundle (missing index or responses section)');
  }
  const [index] = decode(buf, sections.index);
  const files = new Map();
  for (const [url, [offset]] of index) {
    const [[, body]] = decode(buf, sections.responses + offset);
    const path = urlToPath(url);
    // "/" and "/index.html" usually both exist; an explicit index.html wins.
    if (files.has(path) && !new URL(url).pathname.endsWith('index.html')) continue;
    files.set(path, Buffer.from(body));
  }
  return files;
}

/**
 * Writes every resource of the bundle at `bundlePath` under `outDir`.
 * @returns {number} number of files written
 */
export function extractBundle(bundlePath, outDir) {
  const files = parseBundle(readFileSync(bundlePath));
  const root = resolve(outDir);
  for (const [path, body] of files) {
    const target = resolve(root, path);
    if (target !== root && !target.startsWith(root + sep)) {
      throw new Error(`refusing to write outside ${root}: ${path}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  return files.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const raw = args.includes('--raw');
  const [bundle, outDir = 'site'] = args.filter((a) => a !== '--raw');
  if (!bundle) {
    console.error('usage: node tools/extract-swbn.mjs <bundle.swbn> [outDir=site] [--raw]');
    process.exit(2);
  }
  const n = extractBundle(bundle, outDir);
  console.log(`extracted ${n} files into ${join(outDir)}`);
  if (!raw) {
    adaptForWeb(outDir);
    console.log('adapted for the web (launch page, launcher.css, web-bootstrap.js, coi-sw.js, app.webmanifest)');
  }
}
