# Web Blender

Le vrai **Blender 5.3** (alpha), compilé en WebAssembly avec un rendu WebGPU, qui tourne
dans un simple onglet de navigateur. Rien à installer.

![Blender dans le navigateur](docs/capture.png)

Le moteur vient de la release
[`chromeOS-build`](https://github.com/HeyPuter/blender-wasm/releases/tag/chromeOS-build)
du projet [HeyPuter/blender-wasm](https://github.com/HeyPuter/blender-wasm). Leur fichier
`blender5.swbn` est une application web empaquetée pour ChromeOS (« Isolated Web App ») qui
contient le site complet, déjà compilé. Ce dépôt l'extrait et l'adapte pour qu'il
fonctionne comme une page web ordinaire, hébergeable n'importe où, GitHub Pages compris.

## Ce qu'il faut pour l'utiliser

- **Un navigateur avec WebGPU** : Chrome ou Edge récent (version 113 ou plus) sur
  ordinateur, avec l'accélération matérielle activée. Firefox et Safari ne suffisent pas
  pour l'instant.
- **Environ 60 Mo** à télécharger au premier lancement. Le navigateur les garde ensuite
  en cache.
- Au tout premier chargement, **la page se recharge une fois toute seule** : c'est normal
  (voir « Comment ça marche »).

Si le navigateur n'a qu'un rendu WebGPU *logiciel* (pas de GPU disponible), un
avertissement s'affiche : cochez la case pour lancer quand même. Blender sera alors
très lent.

## Lancer en local

Il faut [Node.js](https://nodejs.org) 18 ou plus. Aucune dépendance à installer.

```bash
npm start
# puis ouvrir http://localhost:8080
```

`npm start` lance `tools/serve.mjs`, un petit serveur qui envoie les en-têtes de sécurité
dont Blender a besoin. Options utiles :

```bash
node tools/serve.mjs site 8080 --no-isolation          # sans ces en-têtes, comme GitHub Pages
node tools/serve.mjs site 8080 --base /Web-Blender-/   # sous un sous-chemin, comme GitHub Pages
```

## Mettre en ligne sur GitHub Pages

1. Dans le dépôt sur GitHub : **Settings → Pages → Build and deployment → Source :
   « GitHub Actions »**.
2. Pousser sur `main`, ou lancer le workflow **« Déployer sur GitHub Pages »** à la main
   depuis l'onglet **Actions**.
3. Le site est alors disponible à l'adresse `https://<utilisateur>.github.io/<dépôt>/`.

Le workflow (`.github/workflows/pages.yml`) lance les tests puis publie le dossier
`site/` tel quel. N'importe quel autre hébergeur de fichiers statiques convient aussi :
il suffit de publier le contenu de `site/`.

## Mettre à jour Blender

Quand HeyPuter publie un nouveau `.swbn` :

```bash
node tools/extract-swbn.mjs chemin/vers/blender5.swbn site
```

Le script décode le paquet, réécrit `site/` et applique les adaptations web. Si la page
d'origine a trop changé pour être adaptée sans risque, il s'arrête avec un message
d'erreur au lieu de produire une page à moitié modifiée.

## Comment ça marche

| Fichier | Rôle |
|---|---|
| `site/blender.wasm.zst` | Blender compilé en WebAssembly (23 Mo compressé, 138 Mo une fois décompressé) |
| `site/assets.tar.zst` | ressources de Blender, Python 3.13 et numpy (36 Mo compressé) |
| `site/blender.js` | code de liaison Emscripten |
| `site/assets/index-*.js` | lanceur d'origine : téléchargement, décompression, écran de chargement |
| `site/wgsl-cache.json` | shaders WebGPU précompilés, pour un démarrage plus rapide |
| `site/web-bootstrap.js` | **ajouté** : isolation, puis lancement automatique de Blender |
| `site/coi-sw.js` | **ajouté** : service worker qui ajoute les en-têtes COOP/COEP |
| `tools/extract-swbn.mjs` | extrait un `.swbn` (format CBOR) dans `site/` |
| `tools/web-patch.mjs` | adapte la page ChromeOS pour le web |
| `tools/serve.mjs` | serveur local |

**Pourquoi un service worker ?** Blender utilise plusieurs threads, ce qui demande
`SharedArrayBuffer`. Les navigateurs ne l'autorisent que sur une page « isolée », servie
avec les en-têtes `Cross-Origin-Opener-Policy: same-origin` et
`Cross-Origin-Embedder-Policy: require-corp`. GitHub Pages ne permet pas de les ajouter.
`coi-sw.js` les ajoute donc lui-même à chaque réponse. Au premier passage il doit d'abord
s'installer, d'où le rechargement unique de la page.

**Ce qui a changé par rapport au paquet ChromeOS :**

- `iwa-bootstrap.js`, propre à ChromeOS, est remplacé par `web-bootstrap.js`.
- Le voile noir qui cachait le chargement est retiré : la barre de progression reste
  visible pendant le téléchargement.
- Le lien vers le manifeste est relatif, pour fonctionner sous `/<dépôt>/`.
- La marque « Puter Labs » et les cartes de partage qui pointaient vers leur site sont
  retirées. Le crédit et le lien vers les sources restent affichés.

## Limites connues

- C'est une version **alpha** de Blender portée sur le web : certaines fonctions peuvent
  manquer ou planter.
- Les modules Python qui utilisent `multiprocessing` ne marchent pas (pas de processus
  dans un navigateur).
- **Fichier → Ouvrir** passe par le sélecteur de dossier du navigateur (Chrome/Edge).
  Les préférences et fichiers enregistrés restent dans le stockage du navigateur.

## Tests

```bash
npm test
```

Ils couvrent l'extraction du paquet, les adaptations de la page (y compris le fait de les
appliquer deux fois) et le serveur local. `tools/check-boot.cjs` vérifie en plus que
Blender démarre vraiment dans Chromium (voir l'en-tête du fichier).

## Crédits et licence

- [Blender](https://www.blender.org), par la Blender Foundation et ses contributeurs,
  sous licence GPL.
- Portage WebAssembly/WebGPU par [HeyPuter/blender-wasm](https://github.com/HeyPuter/blender-wasm),
  sous licence GPL v2. C'est là que se trouve le code source du moteur contenu dans `site/`.
- Ce dépôt est distribué sous la même licence (voir [`LICENSE`](LICENSE)).
