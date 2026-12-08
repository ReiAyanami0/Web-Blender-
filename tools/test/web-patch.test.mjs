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
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/index-C7fpELON.css'), '#stage-card.puter-branded{}');
  copyFileSync(join(FIX, 'launcher.js'), join(dir, 'assets/index-ik7j_WkV.js'));
  copyFileSync(join(FIX, 'blender.js'), join(dir, 'blender.js'));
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

const OWN_REPO = 'https://github.com/ReiAyanami0/Web-Blender-';
/** The upstream project's name ("computer" does not count). */
const UPSTREAM = /heyputer|\bputer/i;

/** Every element the upstream launcher looks up (getElementById / querySelector). */
const LAUNCHER_IDS = [
  'splash', 'splash-shell', 'stage-card', 'splash-status', 'progress-phase', 'progress-percent',
  'progress-fill', 'console-output', 'start-btn', 'gpu-warning', 'gpu-warning-text',
  'gpu-ack-row', 'gpu-ack', 'canvas',
];

test('the page mentions no other repository and links only to this project', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const page = html(dir);
  assert.doesNotMatch(page, UPSTREAM);
  assert.doesNotMatch(page, /og:image|twitter:/);
  const github = [...page.matchAll(/href="(https:\/\/github\.com[^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(github)], [OWN_REPO]);
  assert.ok(!existsSync(join(dir, 'og_card.png')), 'share image removed');
});

const FRENCH = /[àâçéèêëîïôûùœÀÂÇÉÈÊ’«»]|\b(Lancer|Recharger|Stockage|Ordinateur|Journal|Préparation)\b/;

test('the launch page is the English "Web Blender" page', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const page = html(dir);
  assert.match(page, /<html lang="en"/);
  assert.match(page, /<title>Web Blender<\/title>/);
  assert.match(page, /<h1[^>]*>Web Blender<\/h1>/);
  assert.match(page, />Launch Blender</);
  assert.match(page, /<summary>Startup log<\/summary>/);
  assert.doesNotMatch(page, FRENCH);
  const css = readFileSync(join(dir, 'launcher.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, FRENCH);
  assert.match(css, /content: "Nothing yet\."/);
});

test('the page keeps every element the launcher needs', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const page = html(dir);
  for (const id of LAUNCHER_IDS) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /class="stage[ "]/);
  assert.match(page, /class="progress-track[ "]/);
});

test('the upstream stylesheet is replaced by launcher.css', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const page = html(dir);
  assert.match(page, /<link rel="stylesheet" href="\.\/launcher\.css" \/>/);
  assert.doesNotMatch(page, /index-C7fpELON\.css/);
  assert.ok(!existsSync(join(dir, 'assets/index-C7fpELON.css')));
  assert.ok(existsSync(join(dir, 'launcher.css')));
  assert.doesNotMatch(readFileSync(join(dir, 'launcher.css'), 'utf8'), UPSTREAM);
  assert.ok(existsSync(join(dir, 'assets/index-ik7j_WkV.js')), 'the launcher itself stays');
});

test('the app manifest is named Web Blender', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const m = JSON.parse(readFileSync(join(dir, 'app.webmanifest'), 'utf8'));
  assert.equal(m.name, 'Web Blender');
  assert.equal(m.short_name, 'Web Blender');
  assert.equal(m.description, 'Blender, the free and open-source 3D creation suite, in a browser tab.');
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

const launcher = (dir) => readFileSync(join(dir, 'assets/index-ik7j_WkV.js'), 'utf8');

test('the launcher drops the zstd decoder and its copy of blender.wasm once they are used', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const js = launcher(dir);
  // The decoder's own memory (~240 MB) goes once both files are decompressed.
  assert.match(js, /RA=FA\(lA\(gA\)\);c=U=void 0;/);
  assert.match(js, /let\[gA,BA\]=await Promise\.all\(/);
  // The browser copies the wasm bytes when it compiles them: ours (138 MB) can go at once.
  assert.match(js, /instantiateWasm:\(I,g\)=>\{const B=BA;return BA=null,WebAssembly\.instantiate\(B,I\)/);
  assert.doesNotMatch(js, /const\[gA,BA\]/);
  adaptForWeb(dir);
  assert.equal(launcher(dir), js, 'adapting twice changes nothing more');
});

test('the open-a-folder dialog also offers the device\'s file chooser', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const js = launcher(dir);
  // web-bootstrap.js adds the button to the dialog (g), with its status line (B) and close (C).
  assert.match(
    js,
    /g\.querySelector\("#dz-cancel"\)\.onclick=\(\)=>C\(null\),window\.WebBlender&&window\.WebBlender\.offerFiles\(g,B,C\),/,
  );
  adaptForWeb(dir);
  assert.equal(launcher(dir), js, 'adapting twice changes nothing more');
});

test('a launcher other than the known build is rejected', () => {
  const dir = makeSite();
  writeFileSync(join(dir, 'assets/index-ik7j_WkV.js'), '/* another launcher */');
  assert.throws(() => adaptForWeb(dir), /index-ik7j_WkV\.js/);
});

const glue = (dir) => readFileSync(join(dir, 'blender.js'), 'utf8');

test('the page may choose how many threads Blender prepares in advance (32 otherwise)', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const js = glue(dir);
  assert.match(js, /var pthreadPoolSize = Module\["pthreadPoolSize"\] \|\| 32;/);
  adaptForWeb(dir);
  assert.equal(glue(dir), js, 'adapting twice changes nothing more');
});

test('GPU buffers and textures Blender lets go of are destroyed, not left to the garbage collector', () => {
  const dir = makeSite();
  adaptForWeb(dir);
  const js = glue(dir);
  assert.match(js, /function webBlenderGpuReclaimer\(/, 'the reclaimer is in the glue, which also runs in workers');
  assert.match(js, /var webBlenderGpu = webBlenderGpuReclaimer\(/);
  assert.match(js, /delete WebGPU\.Internals\.jsObjects\[ptr\];\s+webBlenderGpu\.release\(object\);/);
  assert.match(js, /webBlenderGpu\.hold\(group, /);
  assert.match(js, /webBlenderGpu\.view\(view, texture\);/);
  assert.match(js, /webBlenderGpu\.keep\(current\);/);
  assert.match(js, /webBlenderGpu\.encoder\(encoder\);/);
  assert.match(js, /webBlenderGpu\.finished\(commandEncoder, commands\);/);
  assert.match(js, /queue\.submit\(cmds\);\s+webBlenderGpu\.submitted\(cmds\);/);
  assert.doesNotThrow(() => new Function(js), 'the glue still parses');
  adaptForWeb(dir);
  assert.equal(glue(dir), js, 'adapting twice changes nothing more');
});

test('Emscripten glue other than the known build is rejected', () => {
  const dir = makeSite();
  writeFileSync(join(dir, 'blender.js'), '/* another build */');
  assert.throws(() => adaptForWeb(dir), /blender\.js/);
});
