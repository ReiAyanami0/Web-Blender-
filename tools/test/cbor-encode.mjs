// Test helper: minimal CBOR encoder, just enough to build Signed Web Bundles.
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  if (n < 0x100000000) { const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b; }
  const b = Buffer.alloc(9); b[0] = (major << 5) | 27; b.writeBigUInt64BE(BigInt(n), 1); return b;
}

export function enc(v) {
  if (typeof v === 'number') return head(0, v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(enc)]);
  if (v instanceof Map) {
    const parts = [head(5, v.size)];
    for (const [k, x] of v) parts.push(enc(k), enc(x));
    return Buffer.concat(parts);
  }
  throw new Error('unsupported value ' + v);
}

/** Build a v2 Signed Web Bundle holding `files` ({ "/path": "content" }). */
export function buildBundle(files, origin = 'isolated-app://testid') {
  const responses = [];
  const index = new Map();
  // Offsets are relative to the start of the responses section, which opens
  // with the CBOR header of the responses array.
  const n = Object.keys(files).length;
  let offset = head(4, n).length;
  for (const [path, content] of Object.entries(files)) {
    const headers = enc(new Map([[Buffer.from(':status'), Buffer.from('200')]]));
    const resp = enc([headers, Buffer.from(content)]);
    index.set(origin + path, [offset, resp.length]);
    responses.push(resp);
    offset += resp.length;
  }
  const indexBytes = enc(index);
  const respBytes = Buffer.concat([head(4, n), ...responses]);
  const sectionLengths = enc(['index', indexBytes.length, 'responses', respBytes.length]);
  const wbnHead = Buffer.concat([
    Buffer.from([0x85]),
    enc(Buffer.from('🌐📦')),
    enc(Buffer.from('b2\0\0')),
    enc(sectionLengths),
    head(4, 2),
  ]);
  const totalLen = wbnHead.length + indexBytes.length + respBytes.length + 9;
  const wbn = Buffer.concat([wbnHead, indexBytes, respBytes, head(2, 8), Buffer.alloc(8)]);
  wbn.writeBigUInt64BE(BigInt(totalLen), wbn.length - 8);
  const integrity = enc([
    Buffer.from('🖋📦'),
    Buffer.from('2b\0\0'),
    new Map([['webBundleId', 'testid']]),
    [],
  ]);
  return Buffer.concat([integrity, wbn]);
}
