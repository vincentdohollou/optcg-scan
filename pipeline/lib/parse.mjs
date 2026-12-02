// Analyse des noms / numéros de cartes venant de TCGplayer et Cardmarket.

const NUM_RE = /^[A-Z]{1,5}\d{0,3}-\d{1,4}[A-Z]?$/;

/** Normalise un numéro de carte : "op01-001" -> "OP01-001". */
export function normNum(s) {
  if (!s) return null;
  const n = String(s).toUpperCase().replace(/[‐-―]/g, '-').replace(/\s+/g, '').trim();
  return n || null;
}

export function isCardNumber(s) {
  return NUM_RE.test(normNum(s) || '');
}

/** Valeur d'un champ extendedData TCGplayer. */
export function ext(product, name) {
  const e = (product.extendedData || []).find((x) => x.name === name || x.displayName === name);
  return e ? e.value : null;
}

/**
 * "Roronoa Zoro (001) (Parallel)" -> { base: "Roronoa Zoro", variant: "Parallel" }
 * Retire en fin de nom les étiquettes entre parenthèses ou crochets précédées d'un espace
 * ("(Super Pre-Release) [Winner]") et un numéro répété après un tiret (" - OP09-056").
 * Les parenthèses collées au nom en font partie ("Mr.3(Galdino)").
 * Les étiquettes purement numériques ("001", "047") répètent le numéro : on les retire.
 */
export function parseTcgName(name) {
  let rest = String(name || '').trim();
  const tags = [];
  for (;;) {
    const m =
      rest.match(/\s+\[([^[\]]*)\]\s*$/) ||
      rest.match(/\s+\(([^()]*)\)\s*$/) ||
      rest.match(/\s+-\s+([A-Z]{1,5}\d{0,3}-\d{1,4}[A-Z]?)\s*$/i);
    if (!m) break;
    tags.unshift(m[1].trim());
    rest = rest.slice(0, m.index).trim();
  }
  if (!rest) return { base: String(name || '').trim(), variant: '' };
  const variant = tags.filter((t) => t && !/^\d{1,4}[a-z]?$/i.test(t) && !isCardNumber(t)).join(' · ');
  return { base: rest, variant };
}

/** "Roronoa Zoro (OP01-001)" -> { base: "Roronoa Zoro", num: "OP01-001" } */
export function parseCmName(name) {
  const s = String(name || '').trim();
  const all = [...s.matchAll(/\(([^()]*)\)/g)];
  for (let i = all.length - 1; i >= 0; i--) {
    const cand = normNum(all[i][1]);
    if (isCardNumber(cand)) {
      const base = s.slice(0, all[i].index).trim();
      return { base, num: cand };
    }
  }
  return { base: s, num: null };
}

/** Choix du prix TCGplayer quand un produit a plusieurs sous-types (Normal / Foil). */
export function pickTcgPrice(records, productName = '') {
  if (!records || records.length === 0) return null;
  if (records.length === 1) return records[0];
  const wantsFoil = /parallel|alternate|manga|\bsp\b|special|foil/i.test(productName);
  const withMarket = records.filter((r) => r.marketPrice != null);
  const pool = withMarket.length ? withMarket : records;
  const pref = pool.find((r) => (wantsFoil ? r.subTypeName === 'Foil' : r.subTypeName === 'Normal'));
  return pref || pool[0];
}

/** Clé de recherche plein texte (minuscules, sans accents ni ponctuation). */
export function searchKey(...parts) {
  return parts
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
