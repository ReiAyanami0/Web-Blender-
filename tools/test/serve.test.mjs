import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSiteServer } from '../serve.mjs';

/** <tmp>/site is the root; <tmp>/secret.txt sits right next to it and must stay private. */
function makeRoot() {
  const base = mkdtempSync(join(tmpdir(), 'serve-'));
  const dir = join(base, 'site');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html>hello');
  writeFileSync(join(dir, 'assets', 'app.js'), 'export {}');
  writeFileSync(join(base, 'secret.txt'), 'nope');
  return dir;
}

async function withServer(opts, fn) {
  const server = createSiteServer(opts);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try { await fn(url); } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

test('serves the site with the cross-origin isolation headers Blender needs', async () => {
  await withServer({ root: makeRoot() }, async (url) => {
    const res = await fetch(url + '/');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<!doctype html>hello');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.match(res.headers.get('content-type'), /text\/html/);
  });
});

test('serves JavaScript with a JavaScript content type (module scripts require it)', async () => {
  await withServer({ root: makeRoot() }, async (url) => {
    const res = await fetch(url + '/assets/app.js');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/javascript/);
  });
});

test('isolation: false sends no COOP/COEP, like GitHub Pages', async () => {
  await withServer({ root: makeRoot(), isolation: false }, async (url) => {
    const res = await fetch(url + '/');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cross-origin-opener-policy'), null);
    assert.equal(res.headers.get('cross-origin-embedder-policy'), null);
  });
});

test('base serves the site under a sub-path, like https://user.github.io/repo/', async () => {
  await withServer({ root: makeRoot(), base: '/Web-Blender-/' }, async (url) => {
    assert.equal((await fetch(url + '/Web-Blender-/assets/app.js')).status, 200);
    assert.equal((await fetch(url + '/assets/app.js')).status, 404);
  });
});

test('the sub-path without its trailing slash redirects to it, as GitHub Pages does', async () => {
  await withServer({ root: makeRoot(), base: '/Web-Blender-/' }, async (url) => {
    const res = await fetch(url + '/Web-Blender-', { redirect: 'manual' });
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), '/Web-Blender-/');
  });
});

test('never serves files outside the site root', async () => {
  await withServer({ root: makeRoot() }, async (url) => {
    for (const path of ['/..%2Fsecret.txt', '/%2e%2e/secret.txt', '/assets/..%2F..%2Fsecret.txt']) {
      const res = await fetch(url + path);
      assert.ok(res.status === 403 || res.status === 404, `${path} answered ${res.status}`);
    }
  });
});

test('unknown paths answer 404', async () => {
  await withServer({ root: makeRoot() }, async (url) => {
    assert.equal((await fetch(url + '/missing.js')).status, 404);
  });
});
