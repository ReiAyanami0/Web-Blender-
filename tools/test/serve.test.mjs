import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readlinkSync, writeFileSync, mkdirSync } from 'node:fs';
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

/** How many times this process has `file` open. */
function timesOpen(file) {
  return readdirSync('/proc/self/fd').filter((fd) => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`) === file;
    } catch {
      return false; // closed since the listing
    }
  }).length;
}

test('a download the browser gives up on does not leave its file open', { skip: !existsSync('/proc/self/fd') }, async () => {
  const root = makeRoot();
  const file = join(root, 'blender.wasm.zst');
  writeFileSync(file, Buffer.alloc(20e6));
  await withServer({ root }, async (url) => {
    for (let i = 0; i < 5; i++) {
      const visit = new AbortController();
      const res = await fetch(url + '/blender.wasm.zst', { signal: visit.signal });
      await res.body.getReader().read();
      visit.abort();
    }
    // The server hears about it a moment later.
    for (let i = 0; i < 40 && timesOpen(file); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(timesOpen(file), 0);
  });
});

// /proc/self/mem is a file that can be opened but whose first bytes cannot be read.
test('a file that cannot be read fails its own request, not the server', { skip: !existsSync('/proc/self/mem') }, async () => {
  await withServer({ root: '/proc/self' }, async (url) => {
    const read = fetch(url + '/mem', { signal: AbortSignal.timeout(5000) }).then((res) => res.arrayBuffer());
    await assert.rejects(read, (err) => err.name !== 'TimeoutError');
    assert.equal((await fetch(url + '/missing.js')).status, 404);
  });
});
