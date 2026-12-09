# Web Blender

The real **Blender 5.3** (alpha), compiled to WebAssembly with WebGPU rendering, running
in an ordinary browser tab. Nothing to install.

![Blender in the browser](docs/capture.png)

The engine comes from the
[`chromeOS-build`](https://github.com/HeyPuter/blender-wasm/releases/tag/chromeOS-build)
release of the [HeyPuter/blender-wasm](https://github.com/HeyPuter/blender-wasm) project.
Their `blender5.swbn` file is a web app packaged for ChromeOS (an "Isolated Web App") that
holds the whole site, already compiled. This repository extracts it and adapts it so that
it works as an ordinary web page, which can be hosted anywhere, GitHub Pages included.

## What you need

- **A WebGPU browser**: on a computer, a recent Chrome or Edge (version 113 or later),
  with hardware acceleration turned on. EEVEE (Material Preview, Rendered view, F12 with
  EEVEE) needs **version 142 or later** with a graphics card: elsewhere, Blender renders
  with Workbench (see below).
- **On a phone or tablet**, Blender runs, but it is a tight fit: you need a recent device,
  because the browser closes a tab that uses too much memory. Before downloading anything,
  the page says so, shows the touch gestures and waits for "Launch Blender". It then starts
  Blender with fewer threads, to save memory. If the tab closes anyway, the page tells you
  on your next visit at which step it happened.
- **No private browsing on iPhone or iPad**: those tabs refuse the page the file storage
  (OPFS) where Blender keeps its files. The page checks this before downloading and says
  so; without that check, Blender stayed stuck on "Starting…".
- **About 60 MB** to download the first time. The browser then keeps it in its cache.
- On the very first visit, **the page reloads once by itself**: this is expected (see
  "How it works").

If the browser only has *software* WebGPU rendering (no GPU available), a warning is
shown: tick the box to launch anyway. Blender will then be very slow.

**Without EEVEE.** EEVEE's shaders use texture formats that WebGPU only offers with its
`texture-formats-tier1` and `texture-formats-tier2` features: Chrome and Edge 142 or later
with a graphics card have them; software WebGPU, older versions and Firefox do not. There,
Material Preview, the Rendered view or F12 with EEVEE froze the whole page. The page now
checks the adapter first (the WebGPU check reads "no EEVEE"), and Blender starts with
**Workbench**, in every file it opens. Material Preview is then hidden, and the Rendered
view and F12 render with Workbench. Picking EEVEE by hand is turned back, with a message
that says why.

**On a touch screen**, gestures are turned into mouse input for Blender:

| Gesture | In Blender |
|---|---|
| Tap | click |
| Drag one finger | left-button drag (box select, sliders…) |
| Drag two fingers | middle button: rotate the 3D view, scroll elsewhere |
| Pinch or spread | mouse wheel: zoom |
| Long press, or two-finger tap | right click (context menu) |

## Run it locally

You need [Node.js](https://nodejs.org) 18 or later. There are no dependencies to install.

```bash
npm start
# then open http://localhost:8080
```

`npm start` runs `tools/serve.mjs`, a small server that sends the security headers
Blender needs. Useful options:

```bash
node tools/serve.mjs site 8080 --no-isolation          # without those headers, like GitHub Pages
node tools/serve.mjs site 8080 --base /Web-Blender-/   # under a sub-path, like GitHub Pages
```

## Online

**https://reiayanami0.github.io/Web-Blender-/**

GitHub Pages serves the `gh-pages` branch, which holds a copy of `site/`. It updates by
itself: on every push to the default branch, the **"Publish to GitHub Pages"** workflow
(`.github/workflows/pages.yml`) runs the tests, then copies `site/` to `gh-pages`. You can
also run it by hand from the **Actions** tab, or publish from your own computer:

```bash
bash tools/publish-gh-pages.sh
```

For a copy of this repository elsewhere: **Settings → Pages → "Deploy from a branch"**,
branch `gh-pages`, folder `/ (root)`. Any other static file host works too: just publish
the contents of `site/`.

## iPhone and iPad app

**Download: [`WebBlender.ipa`](https://github.com/ReiAyanami0/Web-Blender-/releases/tag/ios-app)**

The same Blender as an app. The whole site is inside it, so nothing is downloaded when it
starts. It needs **iOS 26 or later** (Blender draws with WebGPU) and a recent device.

The `.ipa` is **not signed**: iOS only installs an app signed for the device, so you sign
it while installing it, with one of:

- **[Sideloadly](https://sideloadly.io)** (Windows or Mac): drag the `.ipa` in, sign in
  with your Apple ID, plug in the phone, press Start. With a free Apple ID the app works
  for 7 days; then install it again.
- **[AltStore](https://altstore.io)**: the same idea, and it renews the app every 7 days.
- **A paid Apple Developer account**: the app lasts a year.

Then, on the device: **Settings → General → VPN & Device Management**, trust your Apple ID,
and turn on **Developer Mode** if iOS asks.

How it works: the app (`ios/`) is a full-screen web view. A small web server inside the app
(`ios/LocalServer/`) serves the site on `http://127.0.0.1`, with the cross-origin isolation
headers, so Blender gets its threads without the service worker. **File → Save** asks where
to put the file in the Files app; links to the web open in Safari.

The **"Build the iOS app"** workflow (`.github/workflows/ios.yml`) builds it on GitHub's Mac
machines whenever `ios/` or `site/` changes: it tests the server, builds the `.ipa`, starts
the app in an iPhone simulator (`ios/simulator-check.sh`), then posts the `.ipa` on the
`ios-app` release. To build it on a Mac yourself:

```bash
brew install xcodegen
cd ios && xcodegen generate && open WebBlender.xcodeproj
```

## Updating Blender

When HeyPuter publishes a new `.swbn`:

```bash
node tools/extract-swbn.mjs path/to/blender5.swbn site
```

The script decodes the package, rewrites `site/` and applies the web adaptations. If the
original page has changed too much to be adapted safely, it stops with an error message
instead of producing a half-modified page.

## How it works

| File | Role |
|---|---|
| `site/blender.wasm.zst` | Blender compiled to WebAssembly (23 MB compressed, 138 MB once decompressed) |
| `site/assets.tar.zst` | Blender's resources, Python 3.13 and numpy (36 MB compressed) |
| `site/blender.js` | Emscripten glue code |
| `site/assets/index-*.js` | original launcher: download, decompression, loading screen |
| `site/wgsl-cache.json` | precompiled WebGPU shaders, for a faster start |
| `site/web-bootstrap.js` | **added**: isolation, automatic Blender launch, touch gestures |
| `site/coi-sw.js` | **added**: service worker that adds the COOP/COEP headers |
| `tools/extract-swbn.mjs` | extracts a `.swbn` (CBOR format) into `site/` |
| `tools/web-patch.mjs` | adapts the ChromeOS page for the web |
| `tools/serve.mjs` | local server |
| `tools/publish-gh-pages.sh` | copies `site/` to the `gh-pages` branch |

**Why a service worker?** Blender uses several threads, which requires
`SharedArrayBuffer`. Browsers only allow it on an "isolated" page, served with the
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`
headers. GitHub Pages does not let you add them, so `coi-sw.js` adds them itself to every
response. On the first visit it must install first, hence the single reload of the page.

**What changed compared with the ChromeOS package:**

- The home page is replaced by a new launch page, "Web Blender" (`tools/web/index.html`
  and `tools/web/launcher.css`): description, launch steps, progress, browser checks
  (WebGPU, multithreading, computer) and startup log. The only link shown leads to this
  repository's source code. The original launcher script is kept as it is, and its
  messages are shown as it writes them; `web-bootstrap.js` works out the current step
  from them.
- `iwa-bootstrap.js`, specific to ChromeOS, is replaced by `web-bootstrap.js`.
- The link to the manifest is relative, so that it works under `/<repository>/`.
- On phones and tablets, a warning is shown before anything is downloaded, and Blender
  starts with 2 worker threads and 6 workers prepared in advance instead of 32.
- The original launcher and `blender.js` get a few exact replacements
  (`tools/web-patch.mjs`) to save memory: the decompressor and the copy of `blender.wasm`
  are released as soon as they are no longer needed, and the page can choose how many
  workers Blender prepares in advance. Measured in Chromium, with Blender on screen:
  1,465 MB before, 1,309 MB after these releases, 1,050 MB with the phone settings.
- Touch screen gestures are turned into mouse events (see above).
- Without a folder picker, the File → Open dialog only offered to drag and drop a folder,
  which a phone cannot do. An exact replacement in the launcher has `web-bootstrap.js` add
  a **Choose files** button to it (see "Known limitations").
- The WebGPU code in `blender.js` never destroyed the buffers and textures Blender let go
  of: their graphics memory waited for a garbage collection that never came. Every zoom
  on a slightly heavy scene added hundreds of MB (1.5 GB after two pinches on a 5 MB
  file), until iOS closed the page, which then reloaded. `tools/web/gpu-reclaim.js`,
  copied into `blender.js`, destroys them as soon as nothing can use them any more: the
  graphics memory stays around 420 MB.
- On phones, the 3D views of an opened file switch to **Solid** mode: Material Preview and
  Rendered start EEVEE, which on its own reserves more than 1 GB of graphics memory.
- Where WebGPU lacks the texture formats EEVEE needs, Blender starts with Workbench (see
  "Without EEVEE"), through a Python script `web-bootstrap.js` adds to its command line.

## Known limitations

- This is an **alpha** version of Blender ported to the web: some features may be missing
  or crash.
- Python modules that use `multiprocessing` do not work (a browser has no processes).
- **File → Open** uses the browser's folder picker on a computer with Chrome or Edge.
  Elsewhere (iPhone, iPad, Android, Firefox), the **Choose files** button opens the
  device's file picker (the Files app on iPhone): choose the `.blend` file, together with
  the images or other files it uses. They show up in Blender, read-only and without
  subfolders, in `/mnt/Picked files`, with the `.blend` already selected: all that is
  left is to tap **Open**. Textures kept in a subfolder are not found: pack them into the
  `.blend` first (File → External Data → Pack Resources).
- Without a folder picker, **Save** downloads the `.blend` (on iPhone, Safari puts it in
  Downloads, in the Files app). Preferences stay in the browser's storage.
- If one of Blender's threads crashes during startup, the page shows the failure, opens
  the startup log and offers to reload.
- On phones and tablets, Material Preview and Rendered (EEVEE) need more graphics memory
  than a phone allows: the page may be closed.
- Without the `texture-formats-tier1` and `tier2` WebGPU features, there is no EEVEE:
  Workbench renders instead (see "Without EEVEE"). There is no Cycles in this build.
- On phones and tablets, the on-screen keyboard does not open: no text input and no
  keyboard shortcuts. Blender's interface, designed for a mouse, stays small there.
- On iPhone and iPad, it has only been checked in emulation in Chromium: the memory iOS
  gives a tab depends on the device.
- The iOS app is checked in an iPhone simulator on GitHub's Macs: the page is
  cross-origin isolated, its storage works, and it offers WebGPU. These Macs have no
  graphics card, though, so Blender drawing in the app has not been seen yet: only a real
  device can show it.

## Tests

```bash
npm test
```

They cover extracting the package, adapting the page (including applying the changes
twice), freeing graphics memory, the local server and publishing to `gh-pages`.
`tools/check-boot.cjs` also checks that Blender really starts in Chromium (see the header
of the file). The app's web server has its own tests, run on a Mac:

```bash
swift test --package-path ios/LocalServer
```

## Credits and license

- [Blender](https://www.blender.org), by the Blender Foundation and its contributors,
  under the GPL.
- WebAssembly/WebGPU port by [HeyPuter/blender-wasm](https://github.com/HeyPuter/blender-wasm),
  under GPL v2. That is where the source code of the engine in `site/` lives.
- This repository is distributed under the same license (see [`LICENSE`](LICENSE)).
