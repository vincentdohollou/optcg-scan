#!/usr/bin/env bash
# Gestion de la branche `data` (données persistantes : historique des prix, vecteurs de
# reconnaissance, rapports). Elle est extraite dans ./store et republiée à chaque exécution
# sous forme d'un unique commit (sans historique git) pour que le dépôt reste léger.
#
# Usage (dans GitHub Actions) :
#   tools/data-branch.sh pull
#   tools/data-branch.sh push "message de commit"
# Variables : GITHUB_TOKEN, GITHUB_REPOSITORY (fournies par Actions), STORE_DIR (défaut : store)
set -euo pipefail

DIR="${STORE_DIR:-store}"
REMOTE="${DATA_REMOTE:-https://x-access-token:${GITHUB_TOKEN:?GITHUB_TOKEN manquant}@github.com/${GITHUB_REPOSITORY:?GITHUB_REPOSITORY manquant}.git}"

case "${1:-}" in
  pull)
    rm -rf "$DIR"
    if git ls-remote --exit-code --heads "$REMOTE" data >/dev/null 2>&1; then
      git clone --quiet --depth 1 --branch data "$REMOTE" "$DIR"
      echo "Branche data récupérée ($(find "$DIR/snapshots" -name '*.json' 2>/dev/null | wc -l) instantanés)"
    else
      mkdir -p "$DIR"
      echo "Branche data absente : premier lancement, on part de zéro"
    fi
    ;;
  push)
    cd "$DIR"
    cat > README.md <<'EOF'
# Données de l'appli OP Scan

Branche générée automatiquement par GitHub Actions (ne pas modifier à la main).

- `latest/` : dernières données sources (TCGplayer via tcgcsv.com, Cardmarket, taux de change)
- `snapshots/` : un fichier par jour avec les prix, pour les courbes
- `embeddings/` : vecteurs de reconnaissance des cartes
- `calibration/` : seuils de reconnaissance calculés par l'évaluation
- `reports/` : rapports lisibles (`matching.md` : rapprochement Cardmarket, `eval.md` : qualité de reconnaissance)
EOF
    [ -d .git ] || git init --quiet -b data
    git config user.name "github-actions[bot]"
    git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
    if git rev-parse --verify --quiet HEAD >/dev/null; then
      git checkout --quiet --orphan data-next
    fi
    git add -A
    git commit --quiet -m "${2:-Mise à jour des données}"
    git push --quiet --force "$REMOTE" HEAD:data
    echo "Branche data publiée ($(du -sh . --exclude=.git | cut -f1))"
    ;;
  *)
    echo "Usage : $0 pull | push \"message\"" >&2
    exit 1
    ;;
esac
