# OP Scan : contexte pour Claude

Appli personnelle et gratuite de Vincent : on vise une carte **One Piece TCG** avec le téléphone,
la carte reconnue s'affiche en haut avec son prix (Cardmarket €, TCGplayer $), sa tendance et sa
courbe ; un **lot** additionne les cartes scannées à la suite pour connaître la valeur d'un ensemble.

## Architecture

```
GitHub Actions (chaque nuit, .github/workflows/update.yml)
  pipeline/fetch.mjs        prix TCGplayer (tcgcsv.com, cat. 68) + Cardmarket (fichiers publics, jeu 18) + change USD/EUR
  pipeline/backfill-tcg.mjs historique TCGplayer depuis 2024-02 (archives tcgcsv), idempotent
  pipeline/embed.mjs        vecteurs de reconnaissance des nouvelles cartes (DINOv2-small int8, onnxruntime-node)
  pipeline/eval.mjs         évaluation sur photos simulées + calibration des seuils (1 fois par modèle)
  pipeline/build.mjs        rapprochement TCGplayer <-> Cardmarket, fichiers servis à l'appli
  tools/check-web-runtime.mjs  le modèle tourne-t-il à l'identique dans onnxruntime-web ? (bloque le déploiement sinon)
        │                   (web/public/data : catalog.json, prices.json, history/NN.json, index.bin, manifest.json)
        ├─ branche `data`   données persistantes (snapshots/, embeddings/, latest/, reports/), 1 commit forcé
        └─ GitHub Pages     appli statique (Vite) + modèle ONNX + données

Appli (web/, PWA, tout tourne dans le téléphone)
  camera.js   flux caméra, cadre de visée au format carte, découpe de la zone
  worker.js   onnxruntime-web (WASM) + recherche des plus proches voisins dans index.bin
  scanner.js  verrouillage d'une carte (seuils show/lock/high/margin)
  ui.js       bandeau du haut (deux prix), bande des versions, barre du bas (modes), détail + courbe (chart.js), lot, session, recherche, réglages
  collection.js  « Ma collection » en vue portefeuille (valeur, gain/perte €/%, courbe, hausses/baisses), sauvegarde .json
  portfolio.js   calculs du portefeuille, purs et testés : courbes recalées sur le prix du jour, ruptures de données (x5) ignorées
  store.js    tout l'état local (localStorage) : réglages, lot, archives, collection, format de sauvegarde ; mode de scan et session (sessionStorage)
  sw.js       hors ligne + en-têtes COOP/COEP (multi-cœur pour l'inférence)
shared/       code commun Node / navigateur : prétraitement, pooling, format d'index
```

## Règles importantes

- **Pas d'ajout automatique** (choix de Vincent) : tant que la reconnaissance n'est pas fiable
  à 100 %, une carte n'entre dans le lot ou la collection que par un geste (bouton en bas ou
  double tap sur l'image), après vérification visuelle de la version (image officielle dans le
  cadre). Deux modes de scan : Prix (vers le lot) et Collection ; l'appli repart en mode Prix à
  chaque lancement. Une carte ne s'ajoute qu'une fois par passage devant l'objectif ; si des
  versions de même illustration ont des prix très différents, il faut choisir la version d'abord.
- **Le cadre de visée ne doit pas bouger** quand une carte est reconnue (sinon la découpe change
  sous la carte et la reconnaissance se perd) : hauteurs fixes `--panel-h`, `--bar-h`, `--band-h`
  dans `styles.css`, utilisées par `Camera.layoutGuide()`. `tools/make-fakecam.py` reprend ces
  valeurs pour placer la carte du test dans le cadre : les mettre à jour ensemble.

- **Le prétraitement doit rester identique** entre `pipeline/lib/image-node.mjs` (galerie) et
  `web/src/camera.js` (caméra) : même marge intérieure (`inset`), même taille, même normalisation
  (`shared/preprocess.js`). Toute modification qui change les vecteurs doit incrémenter
  `PREPROCESS_VERSION` dans `pipeline/config.mjs` (la clé du modèle change, l'index est recalculé).
- Changer de modèle : éditer `pipeline/model-config.json`. La clé dérivée change, l'index et la
  calibration sont refaits automatiquement au prochain passage de la CI.
- **tcgcsv** : User-Agent identifiable obligatoire (`USER_AGENT`), une mise à jour par 24 h max,
  ~100 ms entre requêtes, ne jamais retélécharger une archive déjà traitée, jamais d'appel depuis
  le navigateur. **Cardmarket** : uniquement les fichiers publics `downloads.s3.cardmarket.com`
  (le site lui-même bloque les robots, ne pas le scraper).
- Le rapprochement Cardmarket est heuristique (les fichiers publics n'indiquent pas la version
  normale / parallèle / SP, et chaque extension a une jumelle japonaise). Rapport :
  `store/reports/matching.md` sur la branche `data`. Corrections : `pipeline/overrides.json`.
- Versions que seul Cardmarket connaît (en pratique la Treasure Rare française de chaque
  extension, absente de TCGplayer) : repérées par `matchCatalog` (`cmOnly`), elles entrent au
  catalogue sous l'identifiant `CM_ONLY_BASE` + idProduct (`shared/ids.js`), drapeau `x`, sans
  image ni vecteur. Au scan de la version normale, elles comptent comme version possible (choix
  demandé si les prix s'écartent). Si TCGplayer les ajoute un jour, les exemplaires enregistrés
  suivent la nouvelle carte (`remapIds` au démarrage).
- Interface et textes en **français**. Pas de tiret cadratin dans les textes affichés ou
  rédigés pour Vincent (virgules, deux-points ou parenthèses à la place).
- Commentaires de code en français.
- Format du fichier de sauvegarde (`store.js`, `BACKUP_VERSION`) : rester capable de relire les
  anciennes versions ; tout contenu importé est nettoyé (`parseBackup`) et affiché en texte, jamais
  interprété comme du HTML.

## Sécurité (dépôt public)

- Jamais de clé API, jeton, mot de passe ou donnée personnelle dans le code, les données ou
  l'historique git. Un secret éventuel va dans les secrets GitHub Actions et passe par `env:`
  uniquement à l'étape qui en a besoin. Vérifier avant chaque push (`detect-secrets scan`).
- Workflows : `permissions: contents: read` par défaut, droits élargis seulement au job qui en a
  besoin ; actions épinglées par SHA de commit (avec la version en commentaire) ; `npm ci
  --ignore-scripts` ; `persist-credentials: false` ; jamais de `pull_request_target` ; les entrées
  de workflow passent par `env:` plutôt que d'être interpolées dans `run:`.
- La politique de sécurité du contenu est injectée par `vite.config.mjs` (version publiée) : toute
  nouvelle origine (image, API) doit y être ajoutée explicitement.

## Commandes

```bash
npm ci                      # .npmrc saute le téléchargement CUDA d'onnxruntime-node
npm test                    # tests unitaires du pipeline (node:test)
npm run dev:fixtures        # données factices + modèle de test minuscule (hors ligne)
npm run dev                 # appli en local (http://localhost:5173)
npm run build && npx vite preview --port 4173 &   # version de production
npm run e2e                 # test de bout en bout dans Chrome avec fausse caméra (Playwright Python)
STORE_DIR=store node pipeline/fetch.mjs           # données réelles (nécessite l'accès réseau)
```

Variables utiles : `STORE_DIR` (données persistantes), `MODEL_CONFIG` (autre config de modèle),
`IMG_SOURCE` (images locales au lieu du CDN TCGplayer), `IMG_BASE` (URL des images dans l'appli),
`EMBED_LIMIT` (limiter le nombre de vecteurs calculés), `CM_ONLY_MIN_PRODUCTS` (taille minimale
d'une extension pour y chercher les versions propres à Cardmarket, 100 par défaut, 10 pour les
données factices), `WEB_DATA_DIR` (où écrire les fichiers de l'appli).

## Où regarder en cas de problème

- Résumé de chaque exécution : onglet Actions, page du run (résumé du job).
- Qualité de reconnaissance : `reports/eval.md` (branche `data`), relancer avec
  « Run workflow » + `recalibrate`.
- Réglage `Afficher les scores` dans l'appli : score, marge, temps d'inférence en direct.
