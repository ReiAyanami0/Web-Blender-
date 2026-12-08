// Turns the site extracted from the ChromeOS Isolated Web App bundle into a plain
// web page that works on any static host, GitHub Pages included.
//
// The page is replaced by the launch page in tools/web/ (index.html, launcher.css),
// wired to the launcher script of the original page. That script and the Emscripten glue
// (blender.js) get a few exact replacements so that Blender needs less memory, which
// phones are short of (LAUNCHER_PATCHES, GLUE_PATCHES).
//
// Every change is idempotent: running it on an already adapted site changes nothing.
// A page in which no launcher script can be found, or a script without the exact code to
// replace, is rejected, so a future upstream bundle gets noticed instead of being
// half-adapted.
import { readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_FILES = join(dirname(fileURLToPath(import.meta.url)), 'web');

/** Name and description shared by the page and the app manifest. */
const APP_NAME = 'Web Blender';
const APP_DESCRIPTION = 'Blender, the free and open-source 3D creation suite, in a browser tab.';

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
  return entry;
}

/**
 * Memory the launcher holds for nothing, which matters on phones (the tab is closed
 * beyond about 1.3 GB). Each pair is [original, replacement] in the minified launcher:
 * - its zstd decoder keeps its own wasm memory (input + output, ~240 MB) for the whole
 *   session: drop the decoder once both files are decompressed;
 * - the decompressed blender.wasm (138 MB) stays referenced after Blender is compiled,
 *   although the browser copies the bytes it compiles: drop ours as soon as it is handed over.
 * And one thing phones cannot do: without a folder picker (iPhone, iPad, Android), File →
 * Open only offers to drag and drop a folder. Let web-bootstrap.js add the device's file
 * chooser to that dialog (g), with its status line (B) and close (C).
 */
const LAUNCHER_PATCHES = [
  ['const[gA,BA]=await Promise.all(', 'let[gA,BA]=await Promise.all('],
  ['RA=FA(lA(gA));', 'RA=FA(lA(gA));c=U=void 0;'],
  [
    'instantiateWasm:(I,g)=>(WebAssembly.instantiate(BA,I).then(B=>g(B.instance,B.module)),{})',
    'instantiateWasm:(I,g)=>{const B=BA;return BA=null,WebAssembly.instantiate(B,I).then(Q=>g(Q.instance,Q.module)),{}}',
  ],
  [
    'g.querySelector("#dz-cancel").onclick=()=>C(null),',
    'g.querySelector("#dz-cancel").onclick=()=>C(null),window.WebBlender&&window.WebBlender.offerFiles(g,B,C),',
  ],
];

/**
 * The Emscripten glue starts 32 Web Workers for Blender's threads before Blender even
 * runs, each with its own copy of the glue and its own instance of Blender. Let the page
 * choose fewer (Module.pthreadPoolSize): Blender's main loop runs in a thread of its own
 * (PROXY_TO_PTHREAD), so a thread started once the pool is empty gets a new worker.
 */
/**
 * The WebGPU glue never calls destroy() on a buffer or texture Blender lets go of: it
 * only forgets the JavaScript object, and the graphics memory behind it waits for a
 * garbage collection that the small JavaScript objects never trigger. Zooming a heavy
 * scene leaks hundreds of MB that way, until iOS closes the page. The reclaimer of
 * web/gpu-reclaim.js destroys them once nothing can use them any more.
 */
const GPU_RECLAIMER = readFileSync(join(WEB_FILES, 'gpu-reclaim.js'), 'utf8').trim();
const RECLAIMABLE =
  'o => (typeof GPUBuffer != "undefined" && o instanceof GPUBuffer) || (typeof GPUTexture != "undefined" && o instanceof GPUTexture)';

const GLUE_PATCHES = [
  ['var pthreadPoolSize = 32;', 'var pthreadPoolSize = Module["pthreadPoolSize"] || 32;'],
  [
    `function _emwgpuDelete(ptr) {
  ptr >>>= 0;
  delete WebGPU.Internals.jsObjects[ptr];
}`,
    `${GPU_RECLAIMER}

var webBlenderGpu = webBlenderGpuReclaimer(${RECLAIMABLE});

function _emwgpuDelete(ptr) {
  ptr >>>= 0;
  var object = WebGPU.Internals.jsObjects[ptr];
  delete WebGPU.Internals.jsObjects[ptr];
  webBlenderGpu.release(object);
}`,
  ],
  [
    '  WebGPU.Internals.jsObjectInsert(ptr, device.createBindGroup(desc));',
    `  var group = device.createBindGroup(desc);
  webBlenderGpu.hold(group, desc["entries"].map(entry => entry["resource"]["buffer"] || entry["resource"]));
  WebGPU.Internals.jsObjectInsert(ptr, group);`,
  ],
  [
    '  WebGPU.Internals.jsObjectInsert(ptr, texture.createView(desc));',
    `  var view = texture.createView(desc);
  webBlenderGpu.view(view, texture);
  WebGPU.Internals.jsObjectInsert(ptr, view);`,
  ],
  [
    '    WebGPU.Internals.jsObjectInsert(texturePtr, context.getCurrentTexture());',
    `    var current = context.getCurrentTexture();
    webBlenderGpu.keep(current);
    WebGPU.Internals.jsObjectInsert(texturePtr, current);`,
  ],
  [
    '  WebGPU.Internals.jsObjectInsert(ptr, device.createCommandEncoder(desc));',
    `  var encoder = device.createCommandEncoder(desc);
  webBlenderGpu.encoder(encoder);
  WebGPU.Internals.jsObjectInsert(ptr, encoder);`,
  ],
  [
    '  WebGPU.Internals.jsObjectInsert(ptr, commandEncoder.finish());',
    `  var commands = commandEncoder.finish();
  webBlenderGpu.finished(commandEncoder, commands);
  WebGPU.Internals.jsObjectInsert(ptr, commands);`,
  ],
  ['  queue.submit(cmds);', '  queue.submit(cmds);\n  webBlenderGpu.submitted(cmds);'],
];

/** Applies [original, replacement] pairs to `file`, each original found exactly once. */
function patchFile(file, patches) {
  let js = readFileSync(file, 'utf8');
  for (const [original, replacement] of patches) {
    if (js.includes(replacement)) continue; // already adapted
    if (js.split(original).length !== 2) {
      throw new Error(`${file}: unexpected build, cannot find "${original}" exactly once`);
    }
    js = js.replace(original, replacement);
  }
  writeFileSync(file, js);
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
  patchFile(join(dir, adaptIndex(dir)), LAUNCHER_PATCHES);
  patchFile(join(dir, 'blender.js'), GLUE_PATCHES);
  adaptManifest(dir);
  for (const name of ['web-bootstrap.js', 'coi-sw.js', 'launcher.css']) {
    copyFileSync(join(WEB_FILES, name), join(dir, name));
  }
  // IWA-only script, and the original share card no page references any more.
  for (const name of ['iwa-bootstrap.js', 'og_card.png']) rmSync(join(dir, name), { force: true });
}
