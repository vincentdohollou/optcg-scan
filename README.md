# OP Scan

Appli perso et gratuite pour **scanner des cartes One Piece TCG** et voir tout de suite leur prix.

- Tu vises une carte : elle apparaît **en haut** (image de référence pour vérifier que c'est la bonne
  version) avec le **prix Cardmarket** (tendance), le prix **TCGplayer**, le prix de la **version japonaise**,
  la variation sur 30 jours et une mini-courbe.
- Touche la carte pour le **détail** : courbe complète (1 mois à « Tout », depuis février 2024 pour
  TCGplayer), moyennes 1/7/30 jours, prix le plus bas, toutes les versions du même numéro, liens.
- Le prix s'affiche aussi **en grand directement sur la carte filmée**.
- **Lot** : vérifie la carte en haut, puis touche le gros bouton **Ajouter** en bas (il affiche le
  prix) ou **tape deux fois sur l'image**. Rien n'est ajouté sans ton geste, pour qu'une erreur
  de reconnaissance n'entre jamais dans le lot. La même carte ajoutée deux fois augmente sa
  quantité ; « Annuler » retire le dernier ajout. Le total s'additionne en bas. Export CSV,
  partage, lots archivés.
- Si la reconnaissance hésite entre deux versions (normale / parallèle...), les vignettes
  « Pas la bonne version ? » permettent de corriger d'un geste avant d'ajouter.
- **Ma collection, vue portefeuille** (comme un portefeuille d'actions) : valeur totale, gain ou
  perte en € et en % sur 1 jour, 7 jours, 1 mois, 3 mois, 1 an ou depuis le début, courbe de la
  valeur, plus fortes hausses et baisses, et la variation de chaque carte. On la remplit depuis le
  lot (« Ranger dans ma collection ») ou la fiche d'une carte (« + Ma collection »). Une carte déjà
  possédée est signalée en haut quand tu la scannes (✓ ×2).
  L'historique Cardmarket se construit chaque nuit depuis la mise en service : en attendant, les
  variations sont estimées d'après les courbes TCGplayer (depuis 2024) recalées sur le prix
  Cardmarket du jour, et l'appli l'indique.
- **Sauvegarde dans un fichier** : collection et lots sont gardés automatiquement sur l'appareil ;
  « Enregistrer dans un fichier » crée un `.json` à garder (Fichiers, Drive...) et « Ouvrir une
  sauvegarde » le relit, sur le même appareil ou un autre (remplacer ou ajouter).
- Les cartes **françaises et japonaises** sont reconnues aussi : la reconnaissance se fait sur
  l'illustration.

## Comment ça marche

| Élément | Choix | Pourquoi |
|---|---|---|
| Appli | PWA (site web installable) | gratuite, pas de store, marche sur Android et iPhone |
| Hébergement | GitHub Pages | gratuit |
| Reconnaissance | modèle de vision DINOv2-small (int8, 25 Mo) exécuté **dans le téléphone** | pas de serveur, pas d'abonnement, rapide (environ 0,2 à 0,4 s par analyse) |
| Prix € | guide des prix public **Cardmarket** (quotidien) | référence en France |
| Prix $ et images | **TCGplayer** via tcgcsv.com (quotidien, archives depuis 02/2024) | catalogue complet avec toutes les versions |
| Mise à jour | GitHub Actions chaque nuit | gratuit, automatique |

Les prix Cardmarket n'indiquent pas la version (normale, parallèle, SP...) : le rapprochement est
calculé (numéro, extension, ordre de sortie, cohérence des prix). Quand il est incertain, le prix
est marqué **≈**. L'historique Cardmarket démarre le jour de la mise en service et se construit
chaque nuit ; celui de TCGplayer est rattrapé automatiquement depuis février 2024.

## Mise en service

1. Créer un dépôt GitHub **public** (GitHub Pages est gratuit pour les dépôts publics).
2. Y pousser ce code sur la branche `main`.
3. **Settings → Pages → Build and deployment → Source : GitHub Actions**.
4. **Actions → « Données et déploiement » → Run workflow**. Le premier passage prend 30 à 60 min
   (téléchargement des ~7 000 images de cartes, calcul de l'index, historique depuis 2024,
   évaluation). Les suivants prennent quelques minutes.
5. Ouvrir `https://<pseudo>.github.io/<dépôt>/` sur le téléphone, autoriser la caméra, puis
   **Ajouter à l'écran d'accueil** (Chrome : menu ⋮ ; Safari : bouton Partager).

Au premier lancement l'appli télécharge environ 40 Mo (modèle + moteur), ensuite tout est en cache
et elle fonctionne même hors connexion (avec les prix de la dernière mise à jour en ligne).

## Conseils de scan

- Cadre la carte dans le rectangle, à plat, sans trop de reflet (la lampe aide en intérieur sombre).
- Pour plusieurs exemplaires d'une même carte, touche « Ajouter » plusieurs fois, ou règle la
  quantité dans le lot.
- Réglages → « Afficher les scores » pour voir le score de reconnaissance en direct.

## Limites connues

- Cartes absentes de TCGplayer (certaines exclusivités japonaises) : non reconnues.
- Réimpressions à l'illustration strictement identique : la reconnaissance propose les versions
  possibles, à départager avec les vignettes.
- Les prix sont des indicateurs (tendance, moyennes) et pas des offres en temps réel.

## Sécurité

- **Aucune clé API ni secret** : toutes les sources sont publiques (guide des prix Cardmarket,
  tcgcsv.com, modèle Hugging Face). Le seul jeton utilisé est celui que GitHub fournit à
  l'automatisation pendant son exécution ; il n'est jamais écrit dans le code ni dans les données.
- L'appli ne collecte rien : pas de compte, pas de suivi. Les lots restent dans le téléphone.
- Automatisation durcie : droits minimaux par étape, actions GitHub épinglées par empreinte de
  commit, installation des dépendances sans scripts, mises à jour proposées par Dependabot et
  vérifiées automatiquement (tests + construction) avant fusion.
- Appli publiée avec une politique de sécurité du contenu stricte : elle ne peut charger que ses
  propres fichiers et les images de cartes TCGplayer, et n'envoie aucune donnée ailleurs.
- `.gitignore` bloque les fichiers de secrets courants (`.env`, clés...). Si un jour une clé
  devient nécessaire, elle ira dans **Settings → Secrets and variables → Actions**, jamais dans le code.

## Développement

Voir `CLAUDE.md` pour l'architecture et les commandes. En bref :

```bash
npm ci
npm test
npm run dev:fixtures   # données factices, fonctionne hors ligne
npm run dev
```

Sources : [Cardmarket](https://www.cardmarket.com) (guide des prix public),
[tcgcsv.com](https://tcgcsv.com) (données TCGplayer), images TCGplayer,
modèle [DINOv2](https://huggingface.co/onnx-community/dinov2-small). Usage personnel.
