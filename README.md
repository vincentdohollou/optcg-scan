# OP Scan

Appli web pour scanner des cartes One Piece TCG, voir leur prix (Cardmarket et TCGplayer),
calculer la valeur d'un lot et suivre une collection.

**Appli : https://vincentdohollou.github.io/optcg-scan/**

## Installer sur le téléphone

1. Ouvrir le lien (Chrome sur Android, Safari sur iPhone) et autoriser la caméra.
2. Ajouter l'appli à l'écran d'accueil :
   - Android : menu ⋮, puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».
   - iPhone : bouton Partager, puis « Sur l'écran d'accueil ».

Le premier lancement télécharge le modèle de reconnaissance. Il reste ensuite en cache.

## Fonctions

- **Scan** : la carte reconnue s'affiche en haut avec son prix. Vérifier la version avant d'ajouter.
- **Lot** : bouton « Ajouter » en bas ou double tap sur l'image. Total en bas, export CSV.
- **Fiche d'une carte** : courbe de prix, moyennes Cardmarket, autres versions du même numéro,
  lien vers les ventes eBay de la carte notée PSA 10.
- **Ma collection** : vue portefeuille (valeur totale, gain ou perte en € et en %, courbe,
  plus fortes hausses et baisses).
- **Sauvegarde** : collection et lots restent sur l'appareil. Export et import d'un fichier
  `.json` pour les retrouver ou les copier sur un autre appareil.

## Données

- **Prix en €** : guide des prix public Cardmarket, mis à jour chaque nuit. Historique
  conservé depuis le 1er décembre 2026.
- **Prix en $ et images** : TCGplayer (via tcgcsv.com). Historique depuis février 2024.
- Cardmarket n'indique pas la version d'une carte (normale, parallèle…). Le prix est rattaché
  par calcul et marqué ≈ quand le rattachement est incertain.

## Limites

- Les versions à illustration identique (tampons, réimpressions) ne se distinguent pas à
  l'image : l'appli propose les versions possibles, à choisir à la main.
- Une carte absente de TCGplayer n'est pas reconnue.
- Les prix sont des indicateurs (tendance, moyennes), pas des offres en cours.

## Développement

Architecture, commandes et règles du projet : voir [CLAUDE.md](CLAUDE.md).
Aucune clé ni secret dans le dépôt : toutes les sources de données sont publiques.
