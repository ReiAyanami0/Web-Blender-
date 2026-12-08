#!/usr/bin/env bash
# Publie le contenu d'un dossier (site/ par défaut) à la racine de la branche gh-pages,
# que GitHub Pages sert ensuite tel quel.
#
#   bash tools/publish-gh-pages.sh [dossier=site] [remote=origin] [branche=gh-pages]
#
# - Ajoute un fichier .nojekyll vide : GitHub sert les fichiers sans passer par Jekyll.
# - Le nouveau commit est posé au-dessus du précédent (jamais de push forcé).
# - Si le contenu n'a pas changé, rien n'est publié.
# - L'auteur du commit est l'identité git configurée (user.name / user.email).
set -euo pipefail

dir="${1:-site}"
remote="${2:-origin}"
branch="${3:-gh-pages}"

site_tree="$(git rev-parse "HEAD:${dir}")"
nojekyll="$(git hash-object -w /dev/null)"
tree="$( { git ls-tree "${site_tree}"; printf '100644 blob %s\t.nojekyll\n' "${nojekyll}"; } | git mktree )"

parent=()
if git fetch --quiet --depth=1 "${remote}" "refs/heads/${branch}" 2>/dev/null; then
  previous="$(git rev-parse FETCH_HEAD)"
  if [ "$(git rev-parse "${previous}^{tree}")" = "${tree}" ]; then
    echo "${branch} est déjà à jour, rien à publier."
    exit 0
  fi
  parent=(-p "${previous}")
fi

source_rev="$(git rev-parse --short HEAD)"
commit="$(git commit-tree "${tree}" "${parent[@]}" -m "deploy: site Blender pour GitHub Pages (depuis ${source_rev})")"
git push --quiet "${remote}" "${commit}:refs/heads/${branch}"
echo "Publié ${dir}/ sur ${remote}/${branch} (${commit:0:7})."
