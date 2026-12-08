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
// Code de sortie 0 si tout est bon, 1 sinon.
'use strict';

const path = require('node:path');

let chromium;
try {
  ({ chromium } = require('playwright'));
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
        return {
          isolated: self.crossOriginIsolated,
          drawn: !!(window.__BGUI__ && window.__BGUI__.window),
          status: (document.getElementById('splash-status') || {}).textContent || '',
        };
      });
    } catch {
      // the one-time reload destroyed the execution context: keep polling
    }
    if (state.drawn || /Failed to start/.test(state.status || '')) break;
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
  console.log(`boot: isolated=${state.isolated} drawn=${state.drawn} loads=${navigations} time=${seconds}s`);
  return problems;
}

/** Scenario 2: no service worker possible → a readable error, not a frozen splash. */
async function checkInsecure(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 2000));
  const status = await page.evaluate(() => (document.getElementById('splash-status') || {}).textContent || '');
  await context.close();
  console.log(`insecure origin: "${status}"`);
  return /Failed to start: this page needs cross-origin isolation/.test(status)
    ? []
    : [`insecure origin shows no clear error (status: "${status}")`];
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
