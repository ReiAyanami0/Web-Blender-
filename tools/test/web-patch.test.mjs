import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptForWeb } from '../web-patch.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** A site directory laid out like the extracted chromeOS-build bundle. */
function makeSite() {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  copyFileSync(join(FIX, 'index.html'), join(dir, 'index.html'));
  mkdirSync(join(dir, '.well-known'));
  copyFileSync(join(FIX, 'manifest.webmanifest'), join(dir, '.well-known/manifest.webmanifest'));
  writeFileSync(join(dir, 'iwa-bootstrap.js'), '/* iwa */');
  writeFileSync(join(dir, 'manifest.json'), '{"blender.wasm.zst": 1}');
  writeFileSync(join(dir, 'og_card.png'), 'puter-branded share card');
  return dir;
}

const html = (dir) => readFileSync(join(dir, 'index.html'), 'utf8');

test('the page loads web-bootstrap.js, which starts the app entry, instead of the IWA bootstrap', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const page = html(dir);
  assert.match(page, /<script src="\.\/web-bootstrap\.js" data-app="\.\/assets\/index-ik7j_WkV\.js"><\/script>/);
  assert.doesNotMatch(page, /iwa-bootstrap/);
  assert.doesNotMatch(page, /<script type="module"[^>]*index-ik7j_WkV\.js/);
  assert.ok(existsSync(join(dir, 'web-bootstrap.js')));
  assert.ok(existsSync(join(dir, 'coi-sw.js')));
  assert.ok(!existsSync(join(dir, 'iwa-bootstrap.js')));
});

test('the blank IWA boot veil is removed so the download progress shows', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  assert.doesNotMatch(html(dir), /iwa-boot-veil/);
});

test('the web manifest becomes a relative app.webmanifest and manifest.json is left alone', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  assert.match(html(dir), /<link rel="manifest" href="\.\/app\.webmanifest" \/>/);
  const m = JSON.parse(readFileSync(join(dir, 'app.webmanifest'), 'utf8'));
  assert.equal(m.start_url, './index.html');
  assert.equal(m.scope, './');
  assert.ok(m.icons.every((i) => !i.src.startsWith('/')));
  assert.ok(!existsSync(join(dir, '.well-known')));
  assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), '{"blender.wasm.zst": 1}');
});

test('Puter branding and share cards are removed but the port credit and source link stay', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const page = html(dir);
  assert.doesNotMatch(page, /developer\.puter\.com|og:image|twitter:|Puter Labs|labs-badge/);
  assert.match(page, /href="https:\/\/github\.com\/HeyPuter\/blender-wasm"/);
  assert.match(page, /GPL/);
  assert.ok(!existsSync(join(dir, 'og_card.png')), 'Puter-branded share image removed');
});

test('adapting twice gives the same page as adapting once', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const once = html(dir);
  adaptForWeb(dir);
  assert.equal(html(dir), once);
});

test('a page that matches neither the original nor the adapted markup is rejected', () => {
  const dir = makeSite();
  writeFileSync(join(dir, 'index.html'), '<html><head></head><body></body></html>');
  assert.throws(() => adaptForWeb(dir), /index\.html/);
});
