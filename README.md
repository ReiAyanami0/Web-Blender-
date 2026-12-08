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

- **Un navigateur WebGPU** : sur ordinateur, Chrome ou Edge récent (version 113 ou plus),
  avec l'accélération matérielle activée.
- **Sur téléphone ou tablette**, Blender tourne mais à l'étroit : il faut un appareil
  récent, car le navigateur ferme l'onglet qui prend trop de mémoire. Avant de télécharger
  quoi que ce soit, la page le rappelle, montre les gestes tactiles et attend « Launch
  Blender ». Elle démarre alors Blender avec moins de threads, pour économiser la mémoire.
  Si l'onglet se ferme quand même, la page dit à la visite suivante à quelle étape c'est
  arrivé.
- **Pas de navigation privée sur iPhone ou iPad** : ces onglets refusent à la page
  l'espace de fichiers (OPFS) où Blender range ses fichiers. La page le vérifie avant de
  télécharger et l'indique ; sans cette vérification, Blender restait bloqué sur
  « Starting… ».
- **Environ 60 Mo** à télécharger au premier lancement. Le navigateur les garde ensuite
  en cache.
- Au tout premier chargement, **la page se recharge une fois toute seule** : c'est normal
  (voir « Comment ça marche »).

Si le navigateur n'a qu'un rendu WebGPU *logiciel* (pas de GPU disponible), un
avertissement s'affiche : cochez la case pour lancer quand même. Blender sera alors
très lent.

**Sur écran tactile**, les gestes sont traduits en souris pour Blender :

| Geste | Dans Blender |
|---|---|
| Toucher | clic |
| Glisser un doigt | glisser au bouton gauche (sélection par cadre, curseurs…) |
| Glisser deux doigts | bouton du milieu : tourner la vue 3D, faire défiler ailleurs |
| Pincer ou écarter | molette : zoom |
| Appui long, ou toucher à deux doigts | clic droit (menu contextuel) |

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

## En ligne

**https://reiayanami0.github.io/Web-Blender-/**

GitHub Pages sert la branche `gh-pages`, qui contient une copie de `site/`. Elle se met à
jour toute seule : à chaque push sur la branche par défaut, le workflow
**« Publier sur GitHub Pages »** (`.github/workflows/pages.yml`) lance les tests puis
recopie `site/` dans `gh-pages`. On peut aussi le lancer à la main depuis l'onglet
**Actions**, ou publier depuis son ordinateur :

```bash
bash tools/publish-gh-pages.sh
```

Pour une copie de ce dépôt ailleurs : **Settings → Pages → « Deploy from a branch »**,
branche `gh-pages`, dossier `/ (root)`. N'importe quel autre hébergeur de fichiers
statiques convient aussi : il suffit de publier le contenu de `site/`.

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
| `site/web-bootstrap.js` | **ajouté** : isolation, lancement automatique de Blender, gestes tactiles |
| `site/coi-sw.js` | **ajouté** : service worker qui ajoute les en-têtes COOP/COEP |
| `tools/extract-swbn.mjs` | extrait un `.swbn` (format CBOR) dans `site/` |
| `tools/web-patch.mjs` | adapte la page ChromeOS pour le web |
| `tools/serve.mjs` | serveur local |
| `tools/publish-gh-pages.sh` | copie `site/` dans la branche `gh-pages` |

**Pourquoi un service worker ?** Blender utilise plusieurs threads, ce qui demande
`SharedArrayBuffer`. Les navigateurs ne l'autorisent que sur une page « isolée », servie
avec les en-têtes `Cross-Origin-Opener-Policy: same-origin` et
`Cross-Origin-Embedder-Policy: require-corp`. GitHub Pages ne permet pas de les ajouter.
`coi-sw.js` les ajoute donc lui-même à chaque réponse. Au premier passage il doit d'abord
s'installer, d'où le rechargement unique de la page.

**Ce qui a changé par rapport au paquet ChromeOS :**

- La page d'accueil est remplacée par une nouvelle page de lancement, « Web Blender »,
  en anglais (`tools/web/index.html` et `tools/web/launcher.css`) : description, étapes
  du lancement, progression, vérifications du navigateur (WebGPU, multithread,
  ordinateur) et journal de démarrage. Le seul lien affiché mène au code source de ce
  dépôt. Le script du lanceur d'origine est gardé tel quel, et ses messages, en anglais,
  s'affichent tels quels ; `web-bootstrap.js` en déduit l'étape en cours.
- `iwa-bootstrap.js`, propre à ChromeOS, est remplacé par `web-bootstrap.js`.
- Le lien vers le manifeste est relatif, pour fonctionner sous `/<dépôt>/`.
- Sur téléphone et tablette, un avertissement s'affiche avant tout téléchargement, et
  Blender démarre avec 2 threads de calcul et 6 workers préparés d'avance au lieu de 32.
- Le lanceur d'origine et `blender.js` reçoivent quelques remplacements exacts
  (`tools/web-patch.mjs`) pour économiser la mémoire : le décompresseur et la copie de
  `blender.wasm` sont libérés dès qu'ils ne servent plus, et la page peut choisir combien
  de workers Blender prépare d'avance. Mesuré dans Chromium, Blender affiché : 1 465 Mo
  avant, 1 309 Mo après ces libérations, 1 050 Mo avec les réglages des téléphones.
- Les gestes sur écran tactile sont traduits en événements de souris (voir plus haut).
- Sans sélecteur de dossier, le dialogue de File → Open ne proposait que de glisser-déposer
  un dossier, impossible sur téléphone. Un remplacement exact dans le lanceur y fait ajouter
  par `web-bootstrap.js` le bouton **Choose files** (voir « Limites connues »).
- Le code WebGPU de `blender.js` ne détruisait jamais les tampons et textures que Blender
  lâchait : leur mémoire graphique attendait le ramasse-miettes, qui ne venait pas. Chaque
  zoom sur une scène un peu lourde en ajoutait des centaines de Mo (1,5 Go après deux
  pincements sur un fichier de 5 Mo), jusqu'à ce qu'iOS ferme la page, qui se rechargeait.
  `tools/web/gpu-reclaim.js`, recopié dans `blender.js`, les détruit dès que plus rien ne
  peut s'en servir : la mémoire graphique reste vers 420 Mo.
- Sur téléphone, les vues 3D d'un fichier ouvert passent en mode **Solid** : Material
  Preview et Rendered lancent EEVEE, qui réserve à lui seul plus de 1 Go de mémoire
  graphique.

## Limites connues

- C'est une version **alpha** de Blender portée sur le web : certaines fonctions peuvent
  manquer ou planter.
- Les modules Python qui utilisent `multiprocessing` ne marchent pas (pas de processus
  dans un navigateur).
- **File → Open** passe, sur ordinateur avec Chrome ou Edge, par le sélecteur de dossier du
  navigateur. Ailleurs (iPhone, iPad, Android, Firefox), le bouton **Choose files** ouvre le
  sélecteur de fichiers de l'appareil (l'app Fichiers sur iPhone) : choisissez le `.blend`,
  avec les images ou autres fichiers qu'il utilise. Ils apparaissent dans Blender, en lecture
  seule et sans sous-dossiers, dans `/mnt/Picked files`, le `.blend` déjà choisi : il reste
  à toucher **Open**. Des textures rangées dans un sous-dossier ne sont pas retrouvées :
  emballez-les d'abord dans le `.blend` (File → External Data → Pack Resources).
- Sans sélecteur de dossier, **Save** télécharge le `.blend` (sur iPhone, Safari le range
  dans Téléchargements, dans l'app Fichiers). Les préférences restent dans le stockage du
  navigateur.
- Si un thread de Blender plante pendant le démarrage, la page affiche l'échec, ouvre le
  journal de démarrage et propose de recharger.
- Sur téléphone et tablette, Material Preview et Rendered (EEVEE) demandent plus de
  mémoire graphique qu'un téléphone n'en accorde : la page risque d'être fermée.
- Sur téléphone et tablette, le clavier virtuel ne s'ouvre pas : pas de saisie de texte
  ni de raccourcis clavier. L'interface de Blender, pensée pour la souris, y reste petite.
- Le fonctionnement sur iPhone et iPad n'a été vérifié qu'en émulation dans Chromium : la
  mémoire qu'iOS accorde à un onglet dépend de l'appareil.

## Tests

```bash
npm test
```

Ils couvrent l'extraction du paquet, les adaptations de la page (y compris le fait de les
appliquer deux fois), la libération de la mémoire graphique, le serveur local et la
publication sur `gh-pages`.
`tools/check-boot.cjs` vérifie en plus que Blender démarre vraiment dans Chromium (voir
l'en-tête du fichier).

## Crédits et licence

- [Blender](https://www.blender.org), par la Blender Foundation et ses contributeurs,
  sous licence GPL.
- Portage WebAssembly/WebGPU par [HeyPuter/blender-wasm](https://github.com/HeyPuter/blender-wasm),
  sous licence GPL v2. C'est là que se trouve le code source du moteur contenu dans `site/`.
- Ce dépôt est distribué sous la même licence (voir [`LICENSE`](LICENSE)).
