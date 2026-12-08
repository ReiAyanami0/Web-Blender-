# Nouvelle interface de lancement — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remplacer la page de lancement par une interface neuve « Web Blender », en français, sans aucune mention d'un autre dépôt.

**Architecture:** `adaptForWeb` écrit un gabarit HTML (`tools/web/index.html`) et une feuille (`tools/web/launcher.css`) à la place de la page et de la CSS d'origine ; le lanceur d'origine est gardé. `web-bootstrap.js` traduit les textes du lanceur et pilote étapes et vérifications.

**Tech Stack:** HTML/CSS, JavaScript classique (script non module), Node 22 `node:test` + `node:vm`, Playwright (Chromium) pour l'essai de bout en bout.

**Spec:** `docs/superpowers/specs/2026-12-08-launch-interface-design.md`

## Global Constraints

- Aucune occurrence de `puter` (casse ignorée) ni de lien GitHub autre que `https://github.com/ReiAyanami0/Web-Blender-` dans `site/index.html` et `site/launcher.css`.
- Textes en français, vouvoiement ; titre affiché « Web Blender ».
- Le DOM attendu par le lanceur : ids `splash`, `splash-shell`, `stage-card`, `splash-status`, `progress-phase`, `progress-percent`, `progress-fill`, `console-output`, `start-btn`, `gpu-warning`, `gpu-warning-text`, `gpu-ack-row`, `gpu-ack`, `canvas`, plus `.stage` et `.progress-track`.
- Commits au nom de ReiAyanami0 <358054708+ReiAyanami0@users.noreply.github.com>, sans ligne d'attribution.

## Review Focus

- Page ouverte sur une origine non sécurisée : message d'échec en français lisible, pas de page figée (check-boot `--insecure-host`).
- Téléphone : avis avant tout téléchargement, « Essayer quand même » relance bien (check-boot, scénario téléphone).
- Rendu WebGPU logiciel : la case « Lancer quand même » reste utilisable et libellée en français (check-boot coche `#gpu-ack`).
- Message du lanceur inconnu (nouvelle version) : laissé tel quel, jamais vidé (test `translate` sur texte inconnu).
- Adaptation relancée sur un site déjà adapté : page identique (test d'idempotence).

---

### Task 1: Gabarit de page et adaptation

**Files:**
- Create: `tools/web/index.html`, `tools/web/launcher.css`
- Modify: `tools/web-patch.mjs` (remplace `INDEX_PATCHES` par l'écriture du gabarit)
- Test: `tools/test/web-patch.test.mjs`

**Interfaces:**
- Produces: `adaptForWeb(dir)` inchangée en signature ; le gabarit contient `{{APP_ENTRY}}` (remplacé) ; ids `check-webgpu`, `check-threads`, `check-device` (`data-state`), `<ol class="steps">` avec `li[data-step=download|decompress|start]` (`data-state`), `<details id="startup-log">` contenant `#console-output`.

- [ ] **Step 1: Tests qui échouent** — dans `web-patch.test.mjs` :
  - `the page mentions no other repository` : `assert.doesNotMatch(page, /puter/i)` ; tous les `href="https://github.com/…"` valent `https://github.com/ReiAyanami0/Web-Blender-` ; `<title>Web Blender</title>` ; `<html lang="fr"`.
  - `the page keeps every element the launcher needs` : chaque id de la liste globale présent, `class="stage`, `class="progress-track`.
  - `the upstream stylesheet is replaced by launcher.css` : `site/assets/index-C7fpELON.css` supprimé (créé par `makeSite`), `launcher.css` copié et lié.
  - `the app manifest is named Web Blender`.
  - Supprimer le test qui exige le lien HeyPuter.
- [ ] **Step 2:** `npm test` → les nouveaux tests échouent.
- [ ] **Step 3:** Écrire le gabarit et la CSS ; `adaptForWeb` lit l'entrée (`<script type="module"[^>]*src="…">` ou `data-app="…"`), lève `index.html: unexpected markup, cannot find the launcher entry` sinon, supprime les `<link rel="stylesheet" … href>` de la page d'origine, écrit le gabarit.
- [ ] **Step 4:** `npm test` → tout passe.

### Task 2: Traduction, étapes et vérifications dans web-bootstrap.js

**Files:**
- Modify: `tools/web/web-bootstrap.js`
- Test: `tools/test/web-bootstrap.test.mjs` (nouveau, charge le script dans `vm` sans `document`)

**Interfaces:**
- Produces: `window.WebBlender.translate(kind, text) -> string` avec `kind` ∈ `status|phase|button|gpu` ; texte inconnu rendu tel quel. `window.WebBlender.stepFor(phaseText) -> 'download'|'decompress'|'start'|null`.

- [ ] **Step 1: Tests qui échouent** :
  - `translate('status', 'Downloading Blender · 12.5 MB / 56 MB')` → `'Téléchargement de Blender · 12,5 Mo / 56 Mo'`.
  - `'Decompressing assets'` → `'Décompression des ressources'`, `'Decompressing Blender'` → `'Décompression de Blender'`, `'Ready to launch'` → `'Prêt à démarrer'`, `'Failed to start: boom'` → `'Échec du démarrage : boom'`.
  - `translate('phase', 'Downloading')` → `'Téléchargement'` ; `'Ready'` → `'Prêt'`.
  - `translate('button', 'Starting…')` → `'Démarrage…'`.
  - `translate('gpu', <message logiciel du lanceur avec <code>SwiftShader</code>>)` contient `rendu logiciel`, `extrêmement lent` et garde le `<code>`.
  - `translate('status', 'Something new')` → `'Something new'`.
  - `stepFor('Decompressing')` → `'decompress'`.
- [ ] **Step 2:** `npm test` → échoue.
- [ ] **Step 3:** Implémenter ; un `MutationObserver` (childList, characterData, subtree, attributes `data-phase`/`hidden`) applique `translate` et met à jour étapes et vérifications ; `fail()` et l'avis téléphone écrivent en français et ouvrent le journal en cas d'échec ; sonde WebGPU légère pour `check-webgpu`.
- [ ] **Step 4:** `npm test` → tout passe.

### Task 3: Régénération, essai réel, publication

**Files:**
- Modify: `tools/check-boot.cjs` (attendus français), `site/` (régénéré), `README.md` si un texte décrit l'ancienne page.

- [ ] **Step 1:** check-boot : l'origine non sécurisée attend `/Échec du démarrage : .*HTTPS/` ; la phase finale vérifie que `splash-status` est en français et que la page ne contient pas `puter`.
- [ ] **Step 2:** `node tools/extract-swbn.mjs <blender5.swbn> site` puis `npm test`.
- [ ] **Step 3:** `xvfb-run -a -s "-screen 0 1400x1000x24" node tools/check-boot.cjs site --insecure-host 192.0.2.2` → `OK : Blender démarre.` ; captures ordinateur et téléphone de l'écran de lancement.
- [ ] **Step 4:** Commit au nom de l'utilisateur, push, vérifier les exécutions « Publier sur GitHub Pages » et « pages build and deployment ».
