// Turns the site extracted from the ChromeOS Isolated Web App bundle into a plain
// web page that works on any static host, GitHub Pages included.
//
// Every change is idempotent: running it on an already adapted site changes nothing.
// A page that matches neither the original nor the adapted markup is rejected, so a
// future upstream bundle with a different index.html gets noticed instead of being
// half-patched.
import { readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_FILES = join(dirname(fileURLToPath(import.meta.url)), 'web');
const SOURCE_URL = 'https://github.com/HeyPuter/blender-wasm';

const HEAD_META = `<title>Blender dans le navigateur</title>
    <meta
      name="description"
      content="Blender compilé en WebAssembly avec un rendu WebGPU : la vraie interface de Blender, directement dans un onglet du navigateur."
    />
    <meta name="theme-color" content="#181818" />
    <meta name="color-scheme" content="dark" />`;

// Short on purpose: .nav-brand-label is a flex box, so a long credit wraps into narrow
// columns on a phone. The credit and the source link live in the right-hand link.
const NAV_LEFT = `<div class="nav-left">
          <span class="nav-brand-label">Blender</span>
        </div>`;

/** Each patch: `done` matches the adapted markup, `from` the original one. */
const INDEX_PATCHES = [
  {
    name: 'page metadata (Puter title and share cards)',
    done: /<title>Blender dans le navigateur<\/title>/,
    from: /<title>[\s\S]*?<meta name="twitter:image:alt"[^>]*\/>/,
    to: () => HEAD_META,
  },
  {
    name: 'web manifest link',
    done: /<link rel="manifest" href="\.\/app\.webmanifest" \/>/,
    from: /<link rel="manifest" href="\/\.well-known\/manifest\.webmanifest" \/>/,
    to: () => '<link rel="manifest" href="./app.webmanifest" />',
  },
  {
    name: 'bootstrap scripts',
    done: /<script src="\.\/web-bootstrap\.js" data-app="[^"]+"><\/script>/,
    from: /(?:<!-- Repackaged as an Isolated Web App[\s\S]*?-->\s*)?<script src="\.\/iwa-bootstrap\.js"><\/script>\s*<script type="module" crossorigin src="([^"]+)"><\/script>/,
    to: (_m, entry) => `<script src="./web-bootstrap.js" data-app="${entry}"></script>`,
  },
  {
    name: 'IWA boot veil',
    done: /^(?![\s\S]*iwa-boot-veil)/,
    from: /\s*<!-- Boot veil:[\s\S]*?-->\s*<div id="iwa-boot-veil"[^>]*><\/div>/,
    to: () => '',
  },
  {
    name: 'Puter brand in the top bar',
    done: /<div class="nav-left">\s*<span class="nav-brand-label">Blender<\/span>/,
    from: /<div class="nav-left">[\s\S]*?<\/div>/,
    to: () => NAV_LEFT,
  },
  {
    name: 'port credit and source link',
    done: /HeyPuter\/blender-wasm \(GPL\)/,
    from: /(<a class="nav-link" href=")https:\/\/github\.com\/heyputer\/blender-wasm("[\s\S]*?<\/svg>\s*)GitHub/,
    to: (_m, pre, mid) => `${pre}${SOURCE_URL}${mid}HeyPuter/blender-wasm (GPL)`,
  },
];

function adaptIndex(file) {
  let page = readFileSync(file, 'utf8');
  for (const patch of INDEX_PATCHES) {
    if (patch.done.test(page)) continue;
    if (!patch.from.test(page)) {
      throw new Error(`${file}: unexpected markup, cannot apply "${patch.name}"`);
    }
    page = page.replace(patch.from, patch.to);
  }
  writeFileSync(file, page);
}

function adaptManifest(dir) {
  const iwaManifest = join(dir, '.well-known', 'manifest.webmanifest');
  if (!existsSync(iwaManifest)) return; // already adapted
  const m = JSON.parse(readFileSync(iwaManifest, 'utf8'));
  delete m.permissions_policy; // Isolated Web App only
  Object.assign(m, {
    id: './',
    start_url: './index.html',
    scope: './',
    description:
      'Blender compilé en WebAssembly avec un rendu WebGPU, directement dans un onglet du navigateur.',
  });
  m.icons = (m.icons || []).map((icon) => ({ ...icon, src: icon.src.replace(/^\/+/, '') }));
  writeFileSync(join(dir, 'app.webmanifest'), JSON.stringify(m, null, 2) + '\n');
  rmSync(join(dir, '.well-known'), { recursive: true, force: true });
}

/** Adapts the extracted site in `dir` for the open web (see the header comment). */
export function adaptForWeb(dir) {
  adaptIndex(join(dir, 'index.html'));
  adaptManifest(dir);
  for (const name of ['web-bootstrap.js', 'coi-sw.js']) {
    copyFileSync(join(WEB_FILES, name), join(dir, name));
  }
  // IWA-only script, and the Puter-branded share card no page references any more.
  for (const name of ['iwa-bootstrap.js', 'og_card.png']) rmSync(join(dir, name), { force: true });
}
