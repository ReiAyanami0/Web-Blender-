import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBundle } from './cbor-encode.mjs';
import { parseBundle, extractBundle } from '../extract-swbn.mjs';

test('parseBundle maps each resource URL to a site-relative path and its bytes', () => {
  const buf = buildBundle({ '/': '<html>root</html>', '/assets/app.js': 'console.log(1)' });
  const files = parseBundle(buf);
  assert.deepEqual([...files.keys()].sort(), ['assets/app.js', 'index.html']);
  assert.equal(files.get('assets/app.js').toString(), 'console.log(1)');
});

test('parseBundle prefers an explicit /index.html over the "/" entry', () => {
  const buf = buildBundle({ '/': 'slash', '/index.html': 'explicit' });
  assert.equal(parseBundle(buf).get('index.html').toString(), 'explicit');
});

test("parseBundle puts a folder's index page next to its other files, whatever its name", () => {
  const buf = buildBundle({ '/my%20folder/': 'page', '/my%20folder/app.js': 'js' });
  assert.deepEqual([...parseBundle(buf).keys()].sort(), ['my folder/app.js', 'my folder/index.html']);
});

test('parseBundle rejects a file that is not a web bundle', () => {
  assert.throws(() => parseBundle(Buffer.from('not a bundle at all')), /web bundle/i);
});

test('extractBundle writes every resource under outDir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swbn-'));
  const src = join(dir, 'b.swbn');
  require_write(src, buildBundle({ '/index.html': 'hi', '/a/b/c.txt': 'deep' }));
  const out = join(dir, 'out');
  const n = extractBundle(src, out);
  assert.equal(n, 2);
  assert.equal(readFileSync(join(out, 'a/b/c.txt'), 'utf8'), 'deep');
  assert.ok(existsSync(join(out, 'index.html')));
});

test('extractBundle refuses paths that escape outDir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swbn-'));
  const src = join(dir, 'b.swbn');
  require_write(src, buildBundle({ '/..%2Fevil.txt': 'x' }));
  assert.throws(() => extractBundle(src, join(dir, 'out')), /outside/i);
});

import { writeFileSync as require_write } from 'node:fs';

import { execFileSync } from 'node:child_process';
import { dirname as _dirname } from 'node:path';
import { fileURLToPath as _f2p } from 'node:url';

test('the command line extracts the bundle and adapts it for the web in one go', () => {
  const here = _dirname(_f2p(import.meta.url));
  const fix = (name) => readFileSync(join(here, 'fixtures', name));
  const dir = mkdtempSync(join(tmpdir(), 'swbn-'));
  const src = join(dir, 'b.swbn');
  require_write(src, buildBundle({
    '/index.html': fix('index.html'),
    '/.well-known/manifest.webmanifest': fix('manifest.webmanifest'),
    '/iwa-bootstrap.js': '/* iwa */',
    '/assets/index-ik7j_WkV.js': fix('launcher.js'),
    '/blender.js': fix('blender.js'),
  }));
  const out = join(dir, 'site');
  execFileSync(process.execPath, [join(here, '..', 'extract-swbn.mjs'), src, out]);
  assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /web-bootstrap\.js/);
  assert.ok(existsSync(join(out, 'coi-sw.js')));
});
