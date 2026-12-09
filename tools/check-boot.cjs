#!/usr/bin/env node
// Vérifie de bout en bout que Blender démarre dans Chromium, dans les conditions de
// GitHub Pages : sans en-têtes COOP/COEP côté serveur et sous un sous-chemin.
//
//   node tools/check-boot.cjs [dossier=site] [--screenshot capture.png] [--insecure-host <ip>]
//
// Il faut Playwright (npm i -g playwright, ou déjà présent) et un Chromium avec WebGPU.
// Sans GPU, WebGPU tourne en logiciel (SwiftShader) : la case d'avertissement est alors
// cochée ici, comme le ferait l'utilisateur. Pour une vraie capture d'écran du canvas,
// lancer sous un serveur X, par exemple : xvfb-run -a node tools/check-boot.cjs
//
// --insecure-host <ip> : vérifie en plus que, sur une origine non sécurisée (http vers
// une IP autre que localhost, donc sans service worker possible), la page affiche une
// erreur lisible au lieu de rester bloquée.
//
// Vérifie aussi qu'avec un WebGPU sans les formats de texture d'EEVEE (le WebGPU logiciel
// ici), Blender démarre en Workbench, revient à Workbench si l'on choisit EEVEE, et ne se
// fige ni dans l'espace Shading ni en vue Rendered ; que les gestes tactiles atteignent
// Blender ; qu'un téléphone reçoit un avertissement avant tout téléchargement, avec les
// gestes et un bouton « Launch Blender »,
// et qu'après un onglet fermé faute de mémoire la page dit à quelle étape ; qu'un navigateur qui refuse
// le stockage de fichiers (onglet privé sur iPhone) est arrêté avant le téléchargement ;
// qu'un thread de Blender qui plante au démarrage affiche un échec, pas une attente
// sans fin ; et que, sans sélecteur de dossier (Safari sur iPhone et iPad), un fichier
// .blend enregistré (téléchargé) se rouvre par « Choose files ».
//
// Code de sortie 0 si tout est bon, 1 sinon.
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

let chromium;
let devices;
try {
  ({ chromium, devices } = require('playwright'));
} catch {
  console.error('Playwright est introuvable : npm i -g playwright (ou npx playwright).');
  process.exit(2);
}

const BASE = '/Web-Blender-/';
const BOOT_TIMEOUT_MS = 240000;

function parseArgs(argv) {
  const opts = { root: 'site', screenshot: null, insecureHost: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--screenshot') opts.screenshot = argv[++i];
    else if (argv[i] === '--insecure-host') opts.insecureHost = argv[++i];
    else opts.root = argv[i];
  }
  return opts;
}

async function launchBrowser() {
  return chromium.launch({
    channel: 'chromium',
    headless: !process.env.DISPLAY,
    args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--window-size=1300,900'],
  });
}

/** Scenario 1: the page isolates itself through the service worker, then Blender draws its UI. */
async function checkBoot(browser, url, screenshot) {
  // A computer with a touch screen: touch gestures must reach Blender as mouse events.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, hasTouch: true });
  const page = await context.newPage();
  let navigations = 0;
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));

  await page.goto(url, { waitUntil: 'load' });
  const started = Date.now();
  let state = {};
  while (Date.now() - started < BOOT_TIMEOUT_MS) {
    try {
      state = await page.evaluate(() => {
        const ack = document.getElementById('gpu-ack');
        const ackRow = document.getElementById('gpu-ack-row');
        // Software WebGPU: tick the warning box, as a user would.
        if (ack && ackRow && !ackRow.hidden && !ack.checked) {
          ack.checked = true;
          ack.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const steps = [...document.querySelectorAll('.steps li[data-step]')].map(
          (li) => li.dataset.step + ':' + li.dataset.state,
        );
        const checks = [...document.querySelectorAll('.checks li')].map((li) => li.id + ':' + li.dataset.state);
        return {
          isolated: self.crossOriginIsolated,
          drawn: !!(window.__BGUI__ && window.__BGUI__.window),
          status: (document.getElementById('splash-status') || {}).textContent || '',
          steps: steps.join(' '),
          checks: checks.join(' '),
          otherRepo: /heyputer|\bputer/i.test(document.documentElement.outerHTML), // not "computer"
        };
      });
    } catch {
      // the one-time reload destroyed the execution context: keep polling
    }
    if (state.drawn || /^Failed to start/.test(state.status || '')) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  if (state.drawn) await new Promise((r) => setTimeout(r, 8000)); // let the UI settle
  if (screenshot) await page.screenshot({ path: screenshot });
  const step = await page.evaluate(() => localStorage.getItem('web-blender:step')).catch(() => null);
  const workbench = state.drawn ? await checkWorkbenchOnly(page, logs) : [];
  const touch = state.drawn ? await checkTouch(context, page) : [];
  await context.close();

  const problems = [];
  if (!state.isolated) problems.push('page not cross-origin isolated');
  if (!state.drawn) problems.push(`Blender drew nothing after ${seconds}s (status: "${state.status}")`);
  if (navigations > 2) problems.push(`${navigations} page loads: reload loop`);
  if (errors.length) problems.push('page errors: ' + errors.join(' | '));
  if (state.drawn && !/^Starting Blender/.test(state.status)) problems.push(`status not in English: "${state.status}"`);
  if (state.drawn && state.steps !== 'download:done decompress:done start:active') {
    problems.push(`launch steps not followed: ${state.steps}`);
  }
  if (!/check-webgpu:(ok|warn) check-threads:ok check-storage:ok check-device:ok/.test(state.checks || '')) {
    problems.push(`browser checks wrong: ${state.checks}`);
  }
  if (state.otherRepo) problems.push('the page mentions another repository');
  if (state.drawn && step !== 'running') problems.push(`the page notes step "${step}" while Blender runs`);
  problems.push(...workbench, ...touch);
  console.log(`boot: isolated=${state.isolated} drawn=${state.drawn} loads=${navigations} time=${seconds}s`);
  console.log(`boot: status="${state.status}" steps="${state.steps}" checks="${state.checks}"`);
  return problems;
}

/**
 * A WebGPU without the texture formats EEVEE needs (software WebGPU here): EEVEE froze the
 * whole page in Material Preview. Blender must start with Workbench, turn EEVEE back when
 * it is picked by hand, and keep drawing in the Shading workspace and in Rendered view.
 * Clicks at the places of Blender's factory layout, in a 1280×800 page.
 */
async function checkWorkbenchOnly(page, logs) {
  const limited = await page.evaluate(async () => {
    const adapter = await navigator.gpu.requestAdapter();
    return !(adapter.features.has('texture-formats-tier1') && adapter.features.has('texture-formats-tier2'));
  });
  if (!limited) {
    console.log('workbench: this WebGPU can run EEVEE, nothing to check');
    return [];
  }
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const said = (text) => logs.some((line) => line.includes(text));
  const problems = [];
  const label = await page.evaluate(() => document.getElementById('check-webgpu').textContent);
  if (!/no EEVEE/.test(label)) problems.push(`workbench: the WebGPU check says "${label}"`);
  if (!said('web-blender: limited GPU')) problems.push('workbench: Blender did not start in Workbench');

  // As a mouse does: Blender takes a click on a tab for its own only once the pointer has
  // moved over it (a click that arrives with the first move is lost after a workspace change).
  const click = async (x, y) => {
    await page.mouse.move(x, y, { steps: 5 });
    await pause(300);
    await page.mouse.click(x, y, { delay: 100 });
  };
  await click(640, 792); // the status bar: closes the splash screen
  await pause(3000);
  await click(655, 12); // the Shading workspace: Material Preview in the factory file
  await pause(10000);
  await click(287, 12); // back to Layout
  await pause(4000);
  await click(1068, 244); // Render properties
  await pause(2000);
  await click(1190, 245); // Render Engine
  await pause(2000);
  await click(1177, 268); // EEVEE
  await pause(5000);
  const turnedBack = said('EEVEE is not available, back to Workbench');
  if (!turnedBack) problems.push('workbench: EEVEE picked by hand was not turned back');
  await click(1012, 38); // Rendered view (Material Preview is hidden with Workbench)
  await pause(8000);
  console.log(`workbench: check="${label}" turned back=${turnedBack}`);
  return problems; // checkTouch then shows that Blender still answers
}

/**
 * Touch gestures, on the running Blender: a two-finger slide turns the 3D view, a tap on
 * "File" opens its menu. Compared on screenshots, after checking that the view is still
 * when nothing touches it.
 */
async function checkTouch(context, page) {
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await pause(60); await touch('touchEnd', []); };
  const view = { x: 340, y: 120, width: 600, height: 500 };
  const menu = { x: 0, y: 22, width: 140, height: 220 };

  await tap(640, 792); // the status bar: closes Blender's splash screen, which covers the view
  await pause(4000);
  const still = await page.screenshot({ clip: view });
  await pause(3000);
  const problems = [];
  if (!still.equals(await page.screenshot({ clip: view }))) {
    return ['touch: the 3D view changes on its own, the gestures cannot be checked'];
  }
  await touch('touchStart', [[600, 400], [700, 400]]);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', [[600 + i * 15, 400], [700 + i * 15, 400]]);
    await pause(30);
  }
  await touch('touchEnd', []);
  await pause(5000);
  const turned = !still.equals(await page.screenshot({ clip: view }));
  if (!turned) problems.push('touch: a two-finger slide did not turn the 3D view');

  const before = await page.screenshot({ clip: menu });
  await tap(40, 12);
  await pause(4000);
  const opened = !before.equals(await page.screenshot({ clip: menu }));
  if (!opened) problems.push('touch: a tap on "File" did not open its menu');
  console.log(`touch: view turned=${turned} menu opened=${opened}`);
  return problems;
}

/**
 * Scenario 2: on a phone, Blender is short of room (memory, a 60 MB download, a small
 * screen). The page must say so before downloading anything, show the touch gestures, and
 * start Blender at the visitor's word. After a tab the phone closed (out of memory), the
 * next visit says during which step it happened.
 */
async function checkPhone(browser, url) {
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await context.newPage();
  const heavy = [];
  page.on('request', (r) => { if (/\.(wasm|tar)\.zst$/.test(r.url())) heavy.push(r.url()); });
  await page.goto(url, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 4000));
  const shown = await page.evaluate(() => ({
    warning: !document.getElementById('gpu-warning').hidden,
    text: document.getElementById('gpu-warning-text').textContent,
    gestures: !document.getElementById('touch-help').hidden,
    button: document.getElementById('start-btn').textContent,
    navHeight: Math.round(document.querySelector('.top-nav').getBoundingClientRect().height),
    device: document.getElementById('check-device').dataset.state,
    progressShown: getComputedStyle(document.querySelector('.steps')).display !== 'none',
  }));
  const problems = [];
  if (shown.navHeight > 80) problems.push(`phone: the top bar wraps onto several lines (${shown.navHeight}px tall)`);
  if (!shown.warning || !/phone or tablet/.test(shown.text) || /Last time/.test(shown.text)) {
    problems.push(`phone: no clear notice (${JSON.stringify(shown)})`);
  }
  if (!shown.gestures) problems.push('phone: the touch gestures are not shown');
  if (heavy.length) problems.push('phone: downloads started before any choice: ' + heavy.join(', '));
  if (shown.progressShown) problems.push('phone: the launch steps show although nothing is loading');
  if (shown.device !== 'warn') problems.push(`phone: the device check is "${shown.device}", not a warning`);
  let boot = {};
  if (shown.button === 'Launch Blender') {
    await page.click('#start-btn');
    const started = Date.now();
    while (!heavy.length && Date.now() - started < 30000) await new Promise((r) => setTimeout(r, 500));
    if (!heavy.length) problems.push('phone: "Launch Blender" did not start the download');
    // Then Blender itself, started with fewer threads (memory).
    while (heavy.length && Date.now() - started < BOOT_TIMEOUT_MS) {
      boot = await page.evaluate(() => {
        const ack = document.getElementById('gpu-ack');
        if (ack && !document.getElementById('gpu-ack-row').hidden && !ack.checked) {
          ack.checked = true;
          ack.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return {
          drawn: !!(window.__BGUI__ && window.__BGUI__.window),
          status: document.getElementById('splash-status').textContent,
          args: window.Module ? window.Module.arguments.join(' ') : '',
          pool: window.Module ? window.Module.pthreadPoolSize : undefined,
          workers: typeof PThread !== 'undefined' ? PThread.nextWorkerID - 1 : 0,
        };
      }).catch(() => boot); // the one-time reload destroys the execution context
      if (boot.drawn || /^Failed to start/.test(boot.status || '')) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!boot.drawn) problems.push(`phone: Blender drew nothing (status: "${boot.status}")`);
    // 2 threads, and 3D views opened in Solid (Material Preview would need more than 1 GB)
    const args = boot.args || '';
    if (!/ --threads 2 --python-expr import bpy\n/.test(args) || !/load_post/.test(args) || !/'SOLID'/.test(args)) {
      problems.push(`phone: Blender started with "${boot.args}"`);
    }
    if (boot.pool !== 6 || !(boot.workers >= 6 && boot.workers <= 8)) {
      problems.push(`phone: ${boot.workers} workers for a pool of ${boot.pool}, not about 6`);
    }
  } else {
    problems.push(`phone: no "Launch Blender" button (got "${shown.button}")`);
  }
  await context.close();
  console.log(`phone: notice=${shown.warning} downloads-after-choice=${heavy.length > 0} drawn=${boot.drawn} ` +
    `args="${boot.args}" workers=${boot.workers}`);

  // The phone closed the tab while Blender was being decompressed: no "pagehide" then,
  // so the step noted by the page is still there at the next visit.
  const again = await browser.newContext({ ...devices['iPhone 13'] });
  await again.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      sessionStorage.setItem('web-blender:phone-ok', '1'); // Blender had been launched
      localStorage.setItem('web-blender:step', 'decompress');
    }
  });
  const page2 = await again.newPage();
  await page2.goto(url, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 3000));
  const note = await page2.evaluate(() => ({
    shown: !document.getElementById('gpu-warning').hidden,
    text: document.getElementById('gpu-warning-text').textContent,
  }));
  await again.close();
  console.log(`phone after a closed tab: "${note.text.slice(0, 80)}…"`);
  if (!note.shown || !/^Last time, the page was closed during decompression/.test(note.text)) {
    problems.push(`phone: a tab closed during decompression is not explained (${JSON.stringify(note)})`);
  }
  return problems;
}

/** Scenario 3: no service worker possible → a readable error, not a frozen splash. */
async function checkInsecure(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 2000));
  const { status, threads } = await page.evaluate(() => ({
    status: (document.getElementById('splash-status') || {}).textContent || '',
    threads: document.getElementById('check-threads').dataset.state,
  }));
  await context.close();
  console.log(`insecure origin: "${status}"`);
  const problems = [];
  if (!/^Failed to start: this page must be opened over HTTPS/.test(status)) {
    problems.push(`insecure origin shows no clear error (status: "${status}")`);
  }
  if (threads !== 'bad') problems.push(`insecure origin: the multithread check is "${threads}", not an error`);
  return problems;
}

// What iPhone and iPad private tabs answer when a page asks for its file storage (OPFS).
const REFUSE_STORAGE = `navigator.storage.getDirectory = () => Promise.reject(new DOMException(
  'The operation failed for an unknown transient reason (e.g. out of memory).', 'UnknownError'));`;

/**
 * Scenario 4: the browser refuses the page its file storage (iPhone private tab). The page
 * must say so before downloading anything, instead of hanging once Blender starts.
 */
async function checkStorageRefused(browser, url) {
  const context = await browser.newContext();
  await context.addInitScript(REFUSE_STORAGE);
  const page = await context.newPage();
  const heavy = [];
  page.on('request', (r) => { if (/\.(wasm|tar)\.zst$/.test(r.url())) heavy.push(r.url()); });
  await page.goto(url, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 6000));
  const shown = await page.evaluate(() => ({
    status: document.getElementById('splash-status').textContent,
    storage: (document.getElementById('check-storage') || { dataset: {} }).dataset.state,
  }));
  await context.close();
  console.log(`storage refused: "${shown.status}"`);
  const problems = [];
  if (!/^Failed to start: .*[Pp]rivate browsing/.test(shown.status)) {
    problems.push(`storage refused: no clear error (status: "${shown.status}")`);
  }
  if (shown.storage !== 'bad') problems.push(`storage refused: the storage check is "${shown.storage}"`);
  if (heavy.length) problems.push('storage refused: Blender was downloaded anyway');
  return problems;
}

/**
 * Scenario 5: a thread of Blender fails while it starts (here: storage refused to the
 * workers only, as the main page cannot see it). The page must show the failure and
 * offer a reload, not "Starting…" forever.
 */
async function checkThreadFailure(browser, root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-broken-'));
  for (const name of fs.readdirSync(root)) {
    if (name !== 'blender.js') fs.symlinkSync(path.resolve(root, name), path.join(dir, name));
  }
  fs.writeFileSync(
    path.join(dir, 'blender.js'),
    `if (typeof WorkerGlobalScope !== 'undefined') { ${REFUSE_STORAGE} }\n` +
      fs.readFileSync(path.join(root, 'blender.js'), 'utf8'),
  );
  const { createSiteServer } = await import(path.join(__dirname, 'serve.mjs'));
  const server = createSiteServer({ root: dir, isolation: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://localhost:${server.address().port}/`, { waitUntil: 'load' });
  const started = Date.now();
  let shown = {};
  let frozen = false;
  while (Date.now() - started < 120000) {
    // A page stuck in a loop never answers: give up after 10 s instead of hanging here.
    const answer = page.evaluate(() => {
      const ack = document.getElementById('gpu-ack');
      if (!document.getElementById('gpu-ack-row').hidden && !ack.checked) {
        ack.checked = true;
        ack.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return {
        status: document.getElementById('splash-status').textContent,
        button: document.getElementById('start-btn').textContent,
        logOpen: document.getElementById('startup-log').open,
        start: document.querySelector('.steps li[data-step="start"]').dataset.state,
      };
    });
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 10000));
    const result = await Promise.race([answer, timeout]);
    if (!result) {
      frozen = true;
      break;
    }
    shown = result;
    if (/^Failed to start/.test(shown.status)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await context.close();
  server.closeAllConnections();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`thread failure: "${shown.status}" button="${shown.button}" frozen=${frozen}`);
  const problems = [];
  if (frozen) problems.push('thread failure: the page froze (it no longer answers)');
  if (!/^Failed to start/.test(shown.status)) problems.push(`thread failure: stuck on "${shown.status}"`);
  if (shown.button !== 'Reload the page') problems.push(`thread failure: button "${shown.button}"`);
  if (!shown.logOpen) problems.push('thread failure: the startup log stays closed');
  if (shown.start !== 'error') problems.push(`thread failure: start step is "${shown.start}"`);
  return problems;
}

/**
 * Scenario 6: a browser without a folder picker, like Safari on iPhone and iPad. Saving
 * downloads the .blend; File → Open offers the device's file chooser, and the file picked
 * there opens in Blender.
 */
async function checkPickedFiles(browser, url) {
  const problems = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, acceptDownloads: true });
  await context.addInitScript(() => {
    delete Window.prototype.showDirectoryPicker;
    delete window.showDirectoryPicker;
  });
  const page = await context.newPage();
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  await page.goto(url, { waitUntil: 'load' });
  const started = Date.now();
  let drawn = false;
  while (!drawn && Date.now() - started < BOOT_TIMEOUT_MS) {
    drawn = await page.evaluate(() => {
      const ack = document.getElementById('gpu-ack');
      if (ack && !document.getElementById('gpu-ack-row').hidden && !ack.checked) {
        ack.checked = true;
        ack.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return !!(window.__BGUI__ && window.__BGUI__.window);
    }).catch(() => false); // the one-time reload destroys the execution context
    if (!drawn) await pause(1000);
  }
  if (!drawn) {
    await context.close();
    return ['picked files: Blender drew nothing'];
  }
  await pause(8000);
  await page.mouse.click(640, 792); // the status bar: closes Blender's splash
  await pause(3000);
  await page.mouse.move(640, 400);

  // Save: without a folder picker, the .blend is downloaded.
  const download = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
  await page.keyboard.press('Control+s');
  const saved = await download;
  const blend = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'web-blender-')), 'e2e-picked.blend');
  if (saved) await saved.saveAs(blend);
  if (!saved || !/\.blend$/.test(saved.suggestedFilename()) || fs.statSync(blend).size < 10000) {
    await context.close();
    return [`picked files: saving did not download a .blend (${saved && saved.suggestedFilename()})`];
  }

  // File → Open: the dialog offers the device's file chooser.
  await page.keyboard.press('Escape');
  await pause(1000);
  await page.keyboard.press('Control+o');
  await pause(3000);
  const dialog = await page.evaluate(() => (document.getElementById('localdir-dropzone') || {}).innerText || '');
  if (!/Choose files/.test(dialog)) problems.push(`picked files: File → Open offers no file chooser (${JSON.stringify(dialog)})`);
  else {
    const chooser = page.waitForEvent('filechooser', { timeout: 10000 }).catch(() => null);
    await page.click('#dz-choose');
    const fc = await chooser;
    if (!fc) problems.push('picked files: "Choose files" opened no file chooser');
    else {
      await fc.setFiles([blend]);
      await pause(4000);
      // Blender's file browser, on the picked files, with the .blend already chosen: Open.
      await page.mouse.click(1207, 757);
      let title = '';
      for (let i = 0; i < 20 && !/^e2e-picked\.blend/.test(title); i++) {
        await pause(1000);
        title = await page.title();
      }
      if (!/^e2e-picked\.blend/.test(title)) problems.push(`picked files: the picked .blend did not open (title "${title}")`);
      console.log(`picked files: saved=${saved.suggestedFilename()} opened="${title}"`);
    }
  }
  await context.close();
  return problems;
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  const { createSiteServer } = await import(path.join(__dirname, 'serve.mjs'));
  const server = createSiteServer({ root: opts.root, isolation: false, base: BASE });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  const port = server.address().port;
  const browser = await launchBrowser();
  let problems = [];
  try {
    problems = await checkBoot(browser, `http://localhost:${port}${BASE}`, opts.screenshot);
    problems = problems.concat(await checkPhone(browser, `http://localhost:${port}${BASE}`));
    problems = problems.concat(await checkStorageRefused(browser, `http://localhost:${port}${BASE}`));
    problems = problems.concat(await checkThreadFailure(browser, opts.root));
    problems = problems.concat(await checkPickedFiles(browser, `http://localhost:${port}${BASE}`));
    if (opts.insecureHost) {
      problems = problems.concat(await checkInsecure(browser, `http://${opts.insecureHost}:${port}${BASE}`));
    }
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
  if (problems.length) {
    console.error('ÉCHEC :\n- ' + problems.join('\n- '));
    process.exit(1);
  }
  console.log('OK : Blender démarre.');
})();
