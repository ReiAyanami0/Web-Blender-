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
// Vérifie aussi qu'un téléphone reçoit un avertissement avant tout téléchargement, avec
// un bouton « Essayer quand même » qui lance bien Blender.
//
// Code de sortie 0 si tout est bon, 1 sinon.
'use strict';

const path = require('node:path');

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
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  let navigations = 0;
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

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
          otherRepo: /puter/i.test(document.documentElement.outerHTML),
        };
      });
    } catch {
      // the one-time reload destroyed the execution context: keep polling
    }
    if (state.drawn || /Échec du démarrage/.test(state.status || '')) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  if (state.drawn) await new Promise((r) => setTimeout(r, 8000)); // let the UI settle
  if (screenshot) await page.screenshot({ path: screenshot });
  await context.close();

  const problems = [];
  if (!state.isolated) problems.push('page not cross-origin isolated');
  if (!state.drawn) problems.push(`Blender drew nothing after ${seconds}s (status: "${state.status}")`);
  if (navigations > 2) problems.push(`${navigations} page loads: reload loop`);
  if (errors.length) problems.push('page errors: ' + errors.join(' | '));
  if (state.drawn && !/^Démarrage de Blender/.test(state.status)) problems.push(`status not in French: "${state.status}"`);
  if (state.drawn && state.steps !== 'download:done decompress:done start:active') {
    problems.push(`launch steps not followed: ${state.steps}`);
  }
  if (!/check-webgpu:(ok|warn) check-threads:ok check-device:ok/.test(state.checks || '')) {
    problems.push(`browser checks wrong: ${state.checks}`);
  }
  if (state.otherRepo) problems.push('the page mentions another repository');
  console.log(`boot: isolated=${state.isolated} drawn=${state.drawn} loads=${navigations} time=${seconds}s`);
  console.log(`boot: status="${state.status}" steps="${state.steps}" checks="${state.checks}"`);
  return problems;
}

/**
 * Scenario 2: on a phone, Blender (~1.3 GB of memory) would get the tab killed. The page
 * must say so before downloading anything, and still let the visitor try anyway.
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
    button: document.getElementById('start-btn').textContent,
    navHeight: Math.round(document.querySelector('.top-nav').getBoundingClientRect().height),
    device: document.getElementById('check-device').dataset.state,
    progressShown: getComputedStyle(document.querySelector('.steps')).display !== 'none',
  }));
  const problems = [];
  if (shown.navHeight > 80) problems.push(`phone: the top bar wraps onto several lines (${shown.navHeight}px tall)`);
  if (!shown.warning || !/ordinateur/.test(shown.text)) problems.push(`phone: no clear notice (${JSON.stringify(shown)})`);
  if (heavy.length) problems.push('phone: downloads started before any choice: ' + heavy.join(', '));
  if (shown.progressShown) problems.push('phone: the launch steps show although nothing is loading');
  if (shown.device !== 'warn') problems.push(`phone: the device check is "${shown.device}", not a warning`);
  if (shown.button === 'Essayer quand même') {
    await page.click('#start-btn');
    const started = Date.now();
    while (!heavy.length && Date.now() - started < 30000) await new Promise((r) => setTimeout(r, 500));
    if (!heavy.length) problems.push('phone: "Essayer quand même" did not start the download');
  } else {
    problems.push(`phone: no "Essayer quand même" button (got "${shown.button}")`);
  }
  await context.close();
  console.log(`phone: notice=${shown.warning} downloads-after-choice=${heavy.length > 0}`);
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
  if (!/^Échec du démarrage : cette page doit être ouverte en HTTPS/.test(status)) {
    problems.push(`insecure origin shows no clear error (status: "${status}")`);
  }
  if (threads !== 'bad') problems.push(`insecure origin: the multithread check is "${threads}", not an error`);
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
