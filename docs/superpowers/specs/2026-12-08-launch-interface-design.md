# Nouvelle interface de lancement — conception

## Intention

La page publiée ne doit mentionner aucun autre dépôt que celui du projet, et l'écran
qui s'affiche avant Blender est entièrement refait. Il présente le projet sous son nom
(« Web Blender »), avec une description et une phrase qui dit à quoi sert la page.

## Objectifs

- Aucune mention d'un autre dépôt dans la page : ni lien, ni texte, ni classe CSS
  héritée de la marque d'origine. Le seul lien vers GitHub mène au dépôt du projet
  (« Code source »), ce qui suffit aussi pour la licence GPL.
- Un écran de lancement neuf, entièrement en français (vouvoiement), sombre avec
  l'orange de Blender (#e87d0d) :
  - en-tête : nom + lien « Code source » ;
  - logo, titre « Web Blender », description, but de la page ;
  - une carte de lancement avec trois étapes (Téléchargement, Décompression,
    Démarrage), une barre de progression (pourcentage et Mo), une ligne d'état et
    le bouton « Lancer Blender » ;
  - une rangée de vérifications : WebGPU, multi-thread (isolation), ordinateur ;
  - un « Journal de démarrage » repliable ;
  - l'avertissement téléphone devient un état de la carte.
- Les messages dynamiques du lanceur (anglais) apparaissent en français.

## Hors périmètre

- Le README et package.json gardent leurs crédits : la demande porte sur la page web.
- L'interface de Blender lui-même et la fenêtre « Open a folder » du lanceur restent
  telles quelles.

## Contraintes

- Le lanceur d'origine (assets/index-*.js) est conservé tel quel. Il attend ces
  éléments : `splash`, `splash-shell`, `stage-card`, `splash-status`,
  `progress-phase`, `progress-percent`, `progress-fill`, `console-output`,
  `start-btn`, `gpu-warning`, `gpu-warning-text`, `gpu-ack-row`, `gpu-ack`, `canvas`,
  plus un élément `.stage` et un `.progress-track`. Il pose `data-phase`
  (`loading`, `ready`, `console`) sur `splash-shell`, `stage-card` et `.stage`, et
  ajoute `done` à `#splash` et `ready` à `#canvas` quand Blender dessine.
- L'adaptation reste idempotente et refuse une page qu'elle ne reconnaît pas.
- Lancement automatique, isolation par service worker et avis téléphone inchangés
  dans leur fonctionnement.

## Approches

1. **Garder le lanceur, remplacer HTML et CSS (retenue).** Un gabarit
   `tools/web/index.html` et une feuille `tools/web/launcher.css` remplacent la page et
   le style d'origine ; une couche de traduction dans `web-bootstrap.js` met en
   français les textes que le lanceur écrit. Peu de risque : la logique de
   téléchargement et de démarrage n'est pas touchée.
2. Réécrire le lanceur. Contrôle total, mais il faudrait refaire la décompression
   zstd, l'index tar, l'OPFS, le cache WGSL : beaucoup de risque pour aucun gain
   visible.
3. Modifier la page d'origine par petits remplacements. C'est l'approche actuelle ;
   elle ne permet pas une interface vraiment nouvelle et garde la CSS de marque.

## Décisions de construction (mes choix)

- `adaptForWeb` écrit le gabarit en y injectant l'entrée du lanceur, lue dans la page
  d'origine (`<script type="module" … src>`) ou adaptée (`data-app`). Pas d'entrée
  trouvée : erreur.
- La feuille de style d'origine référencée par la page d'origine est supprimée du site.
- Le manifeste d'application prend le nom « Web Blender ».
- Les traductions sont des fonctions pures exposées sur `window.WebBlender`, testées
  sous Node ; un MutationObserver les applique aux éléments du lanceur.
- Étapes et vérifications sont pilotées par `web-bootstrap.js` (`data-state` :
  `todo`/`active`/`done`, et `pending`/`ok`/`warn`/`bad`).
