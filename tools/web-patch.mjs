// Turns the site extracted from the ChromeOS Isolated Web App bundle into a plain
// web page that works on any static host, GitHub Pages included.
//
// The page is replaced by the launch page in tools/web/ (index.html, launcher.css),
// wired to the launcher script of the original page, which is kept as is.
//
// Every change is idempotent: running it on an already adapted site changes nothing.
// A page in which no launcher script can be found is rejected, so a future upstream
// bundle with a different index.html gets noticed instead of being half-adapted.
import { readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_FILES = join(dirname(fileURLToPath(import.meta.url)), 'web');

/** Name and description shared by the page and the app manifest. */
const APP_NAME = 'Web Blender';
const APP_DESCRIPTION = 'Blender, le logiciel libre de création 3D, dans un onglet de votre navigateur.';

/**
 * The launcher script the page starts: the module entry of the original page, or the
 * data-app attribute of a page this script already wrote. Null for any other page.
 */
function launcherEntry(page) {
  const original = page.match(/<script type="module"[^>]*\ssrc="([^"]+)"[^>]*><\/script>/);
  const adapted = page.match(/<script src="\.\/web-bootstrap\.js" data-app="([^"]+)"><\/script>/);
  return (original || adapted || [])[1] || null;
}

/**
 * Replaces index.html with the launch page template (tools/web/index.html), wired to
 * the same launcher entry, and deletes the original page's own stylesheets.
 */
function adaptIndex(dir) {
  const file = join(dir, 'index.html');
  const page = readFileSync(file, 'utf8');
  const entry = launcherEntry(page);
  if (!entry) throw new Error(`${file}: unexpected markup, cannot find the launcher entry`);
  for (const [, href] of page.matchAll(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[\w.-]+\.css)"/g)) {
    rmSync(join(dir, href), { force: true });
  }
  const template = readFileSync(join(WEB_FILES, 'index.html'), 'utf8');
  writeFileSync(file, template.replace('{{APP_ENTRY}}', entry));
}

function adaptManifest(dir) {
  const iwaManifest = join(dir, '.well-known', 'manifest.webmanifest');
  const webManifest = join(dir, 'app.webmanifest');
  const source = existsSync(iwaManifest) ? iwaManifest : webManifest;
  if (!existsSync(source)) return;
  const m = JSON.parse(readFileSync(source, 'utf8'));
  delete m.permissions_policy; // Isolated Web App only
  Object.assign(m, {
    id: './',
    start_url: './index.html',
    scope: './',
    name: APP_NAME,
    short_name: APP_NAME,
    description: APP_DESCRIPTION,
  });
  m.icons = (m.icons || []).map((icon) => ({ ...icon, src: icon.src.replace(/^\/+/, '') }));
  writeFileSync(webManifest, JSON.stringify(m, null, 2) + '\n');
  rmSync(join(dir, '.well-known'), { recursive: true, force: true });
}

/** Adapts the extracted site in `dir` for the open web (see the header comment). */
export function adaptForWeb(dir) {
  adaptIndex(dir);
  adaptManifest(dir);
  for (const name of ['web-bootstrap.js', 'coi-sw.js', 'launcher.css']) {
    copyFileSync(join(WEB_FILES, name), join(dir, name));
  }
  // IWA-only script, and the original share card no page references any more.
  for (const name of ['iwa-bootstrap.js', 'og_card.png']) rmSync(join(dir, name), { force: true });
}
