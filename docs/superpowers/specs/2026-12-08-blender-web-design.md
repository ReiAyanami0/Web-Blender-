# Blender sur une page web — conception

Date : 2026-12-08 · Statut : approuvé

## Intention

Avoir un vrai Blender utilisable depuis une simple page web, en réutilisant le travail
de portage de HeyPuter/blender-wasm (release `chromeOS-build`) plutôt que de recompiler.

## Ce qu'on reprend de la release

`blender5.swbn` est un Signed Web Bundle (Isolated Web App ChromeOS). Il contient le site
statique complet déjà compilé :

| Fichier | Rôle |
|---|---|
| `blender.wasm.zst` (23 Mo → 138 Mo) | Blender 5.3 alpha compilé en WebAssembly (pthreads, WebGPU) |
| `assets.tar.zst` (36 Mo → 63 Mo) | ressources Blender + Python 3.13 + numpy |
| `blender.js` | glue Emscripten |
| `assets/index-*.js/.css` | lanceur (téléchargement, décompression zstd, splash, montage de dossiers) |
| `wgsl-cache.json` | cache de shaders WGSL précompilés |
| `iwa-bootstrap.js` | spécifique IWA : Trusted Types, auto-lancement, voile noir |

## Objectifs

- Page statique qui démarre Blender dans Chrome/Edge récents (WebGPU).
- Hébergeable sur GitHub Pages (pas d'en-têtes HTTP personnalisés possibles).
- Testable en local avec une commande.
- Pouvoir mettre à jour à partir d'un futur `.swbn` sans travail manuel.

## Non-objectifs

- Recompiler Blender (plusieurs heures, ~145 Mo de wasm).
- Supporter Firefox/Safari sans WebGPU.

## Anti-objectifs

- Se faire passer pour le site officiel de Puter : on retire leur marque et leurs
  métadonnées de partage, mais on garde le crédit et le lien vers les sources (GPL).

## Approches envisagées

1. **Réutiliser le site précompilé du `.swbn` (choisi).** Rapide, déjà testé : Blender
   démarre en ~15 s dans Chromium.
2. Recompiler depuis le dépôt (`make all`). Des heures de build, gros besoins disque/RAM,
   aucun gain fonctionnel.
3. Charger les fichiers depuis la release GitHub à l'exécution. Impossible : pas de CORS
   sur les téléchargements de release.

## Conception

- `tools/extract-swbn.mjs` : décode le bundle (CBOR) sans dépendance et écrit les fichiers
  dans `site/`, puis applique les adaptations web (idempotent).
- `site/web-bootstrap.js` remplace `iwa-bootstrap.js` : garde la barre de progression,
  lance Blender automatiquement quand il est prêt, donne le focus au canvas.
- `site/coi-sw.js` : service worker qui ajoute COOP/COEP/CORP aux réponses, afin
  d'obtenir `crossOriginIsolated` (SharedArrayBuffer) sur GitHub Pages. Une seule
  recharge au premier passage.
- Lien du manifeste rendu relatif (sinon cassé sous `/<dépôt>/`).
- `tools/serve.mjs` : serveur local avec les en-têtes d'isolation.
- `.github/workflows/pages.yml` : déploiement de `site/` sur GitHub Pages.
- README en français, licence GPL-2.0 ou ultérieure (fichier LICENSE repris du portage, comme Blender).

## Laissé à l'implémentation

- Libellés exacts du splash, détails du crédit.
