#!/usr/bin/env bash
# Prépare un jeu de données factice pour développer et tester l'appli hors ligne
# (aucun accès à TCGplayer / Cardmarket / Hugging Face nécessaire).
# Ensuite : npm run dev (ou npm run build && npx vite preview --port 4173 puis python3 tools/e2e.py)
set -euo pipefail
cd "$(dirname "$0")/.."
# CM_ONLY_MIN_PRODUCTS : les extensions factices sont petites (une trentaine de produits)
export STORE_DIR=store-fixture MODEL_CONFIG=tools/test-model-config.json IMG_SOURCE=fixtures/img IMG_BASE=./fixture-img/ CM_ONLY_MIN_PRODUCTS=10
mkdir -p web/public/model web/public/fixture-img
cp tools/test-model.onnx web/public/model/
node tools/make-fixtures.mjs
for f in fixtures/img/*.jpg; do
  b=$(basename "$f" .jpg)
  cp "$f" "web/public/fixture-img/${b}_200w.jpg"
  cp "$f" "web/public/fixture-img/${b}_in_1000x1000.jpg"
done
node pipeline/embed.mjs
node pipeline/build.mjs
echo "Données de test prêtes. Lance : npm run dev"
