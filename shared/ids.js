// Identifiants des cartes, communs au pipeline et à l'appli.
// Une carte est identifiée par son identifiant produit TCGplayer. Une version que seul Cardmarket
// connaît (impression européenne comme la Treasure Rare française d'OP18-009, absente de TCGplayer)
// reçoit CM_ONLY_BASE + son idProduct Cardmarket : les deux plages ne se chevauchent pas
// (les identifiants TCGplayer sont autour de 700 000) et restent des entiers 32 bits.
export const CM_ONLY_BASE = 100_000_000;
export const isCmOnlyId = (id) => Number(id) >= CM_ONLY_BASE;
