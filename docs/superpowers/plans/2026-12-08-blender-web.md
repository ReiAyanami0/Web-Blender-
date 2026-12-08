# Blender sur une page web — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Servir le Blender WebAssembly de la release `chromeOS-build` comme une page web statique, déployable sur GitHub Pages.

**Architecture:** Un script Node sans dépendance extrait le Signed Web Bundle dans `site/` et applique des adaptations web idempotentes (bootstrap, service worker COOP/COEP, nettoyage de marque). Un serveur local et un workflow Pages servent `site/` tel quel.

**Tech Stack:** Node ≥ 18 (ESM, sans dépendance), HTML/JS statique, Playwright (vérification), GitHub Actions Pages.

**Spec:** `docs/superpowers/specs/2026-12-08-blender-web-design.md`

## Global Constraints

- Aucune dépendance npm pour les outils (`tools/*.mjs` = Node intégré uniquement).
- Chemins relatifs partout : le site doit marcher sous `https://<user>.github.io/<dépôt>/`.
- Fichiers commités < 100 Mo chacun (limite GitHub).
- Crédit HeyPuter/blender-wasm + lien des sources visibles (GPL-3.0) ; pas de marque « Puter Labs » ni d'OG pointant vers developer.puter.com.
- Commits au nom de l'utilisateur.

## Review Focus

- Premier chargement sur GitHub Pages (pas d'en-têtes) → une seule recharge, puis `crossOriginIsolated === true` ; jamais de boucle de rechargement.
- Navigateur sans service worker / sans WebGPU → message d'erreur lisible du lanceur, pas d'écran noir.
- Site servi sous un sous-chemin (`/Web-Blender-/`) → tous les fichiers trouvés (manifeste compris).
- Relancer l'extraction sur un `site/` déjà adapté → résultat identique (idempotent).
- Adaptateur WebGPU logiciel → case « lancer quand même » cochée automatiquement, Blender démarre.

---

### Task 1: Extracteur de bundle

**Files:**
- Create: `tools/extract-swbn.mjs`

**Interfaces:**
- Produces: `node tools/extract-swbn.mjs <bundle.swbn> <outDir>` — écrit chaque ressource du bundle sous `<outDir>/<chemin>` (`/` → `index.html`), puis appelle `adaptForWeb(outDir)` (Task 2).

- [ ] Décoder CBOR (entiers, bytes, texte, tableaux, maps) ; bloc d'intégrité puis bundle `b2` ; sections `index` / `responses`.
- [ ] Vérifier : `node tools/extract-swbn.mjs blender5.swbn /tmp/x` liste 17 fichiers, `blender.wasm.zst` = 23 145 906 octets.

### Task 2: Adaptations web

**Files:**
- Create: `tools/web-patch.mjs` (`export function adaptForWeb(dir)`), `tools/web/web-bootstrap.js`, `tools/web/coi-sw.js`
- Modify (généré): `site/index.html`, supprime `site/iwa-bootstrap.js`, `site/.well-known/`

- [ ] `coi-sw.js` : ajoute COOP `same-origin`, COEP `require-corp`, CORP `cross-origin` aux réponses same-origin.
- [ ] `web-bootstrap.js` : enregistre le SW si non isolé (recharge unique protégée par `sessionStorage`), politique Trusted Types par défaut, auto-lancement quand `#start-btn.onclick` existe, coche `#gpu-ack` si logiciel, focus canvas.
- [ ] `index.html` : remplace le script IWA, supprime le voile, manifeste relatif `./app.webmanifest` (`manifest.json` est déjà pris : tailles de décompression lues par le lanceur), titre/description/OG neutres, crédit + lien sources.
- [ ] Vérifier : deux exécutions successives donnent un `index.html` identique.

### Task 3: Serveur local, déploiement, docs

**Files:**
- Create: `tools/serve.mjs`, `.github/workflows/pages.yml`, `README.md`, `LICENSE`, `package.json`, `.gitignore`

- [ ] `serve.mjs [dir] [port]` (défauts `site`, `8080`), option `--no-isolation` pour simuler GitHub Pages.
- [ ] Workflow : `push` sur `main` + `workflow_dispatch` → `actions/upload-pages-artifact` (`site/`) → `actions/deploy-pages`.

### Task 4: Vérification

**Files:**
- Create: `tools/check-boot.cjs`

- [ ] Playwright (Chromium, `--enable-unsafe-webgpu`, Xvfb) : sur `/Web-Blender-/` servi sans en-têtes, attendre `window.__BGUI__.window === true`, vérifier `crossOriginIsolated`, capture d'écran.
