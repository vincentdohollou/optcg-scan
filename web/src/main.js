// Point d'entrée : chargement, caméra, boucle de reconnaissance, câblage de l'interface.
import { Camera } from './camera.js';
import { openCollection } from './collection.js';
import { Recognizer, Tracker } from './scanner.js';
import { imgUrl, isStale, loadCatalog, loadManifest, refPrice, state, url, variantsOf } from './data.js';
import { fmtEur, fmtShortDate } from './format.js';
import {
  addToLot, checkStorage, collectFromScan, getMode, lot, onCollection, onLot, onMode, onSettings, onStorageError,
  ownedQty, remapIds, requestPersistence, session, setMode, settings, uncollect, undoAdd,
} from './store.js';
import { CM_ONLY_BASE, isCmOnlyId } from '../../shared/ids.js';
import {
  currentShown, flyToDest, onViews, openDest, openDetail, openSearch, openSession, openSettings, refreshResultPrice,
  renderBar, renderVersions, sessionTotals, setBandHint, shakeVersions, showResult, toast, viewsOpen,
} from './ui.js';

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------ Chargement
/**
 * Une version vue d'abord seulement sur Cardmarket (identifiant CM_ONLY_BASE + produit) qui arrive
 * ensuite sur TCGplayer change d'identifiant : les exemplaires enregistrés suivent la carte qui
 * porte maintenant ce produit Cardmarket.
 */
function migrateCmOnlyIds() {
  const byCm = new Map();
  for (const c of state.cards) if (c.cm && !c.cmOnly && !byCm.has(c.cm)) byCm.set(c.cm, c.id);
  remapIds((id) => (isCmOnlyId(id) && !state.byId.has(id) ? byCm.get(id - CM_ONLY_BASE) ?? id : id));
}

function bootStep(text, progress) {
  $('boot-step').textContent = text;
  if (progress != null) $('boot-bar').style.width = `${Math.round(Math.min(1, progress) * 100)}%`;
}
function hideBoot() {
  $('boot').hidden = true;
}
function retryButton() {
  return Object.assign(document.createElement('button'), { className: 'btn primary', textContent: 'Réessayer', onclick: () => location.reload() });
}

async function fetchWithProgress(u, onProgress) {
  const res = await fetch(u);
  if (!res.ok) throw new Error(`${u} : HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total) {
    const b = await res.arrayBuffer();
    onProgress(1);
    return b;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  onProgress(1);
  return out.buffer;
}

function registerSW() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker :', e));
  // Au tout premier lancement la page n'est pas encore servie par le service worker : la
  // reconnaissance tourne alors sur un seul cœur. Dès l'ouverture suivante elle en utilise plusieurs.
}

// ------------------------------------------------------------ État du scan
const camera = new Camera($('video'), $('guide'), $('stage'));
let recognizer = null;
let tracker = null;
let ready = false;
let paused = false;
let engineInfo = '';
let audio = null;

let scan = 'none'; // dernier état : none | tentative | locked
let lastLockAt = -1e9;
let current = null; // { card, ambiguous, needsChoice, alts } : carte affichée
let pinned = null; // { card, fromNum, manual } : version choisie à la main
let seenNum = null; // numéro de la carte présente dans le cadre
let added = null; // { id } : carte déjà ajoutée pendant qu'elle est dans le cadre
let lastAddAt = -1e9;

const thresholds = () => {
  const t = state.manifest.thresholds;
  const o = Number(settings.showOffset) || 0;
  return { show: t.show + o, lock: t.lock + o, high: t.high + o, margin: t.margin };
};

/** Une carte est-elle reconnue en ce moment (tolère une image ratée) ? */
const isLive = () => scan === 'locked' || performance.now() - lastLockAt < 400;
const shownCard = () => state.byId.get(currentShown()) || null;
const canAdd = () => Boolean(shownCard()) && (isLive() || Boolean(pinned?.manual));
const needsChoice = () => Boolean(current?.needsChoice) && !pinned;
const qtyIn = (id) => (getMode() === 'coll' ? ownedQty(id) : lot.items.find((x) => x.id === id)?.qty || 0);

// ------------------------------------------------------------ Retours (vibration, son)
function beep(freqs) {
  try {
    audio ??= new AudioContext();
    freqs.forEach((f, i) => {
      const t = audio.currentTime + i * 0.08;
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + 0.11);
    });
  } catch {
    // son indisponible
  }
}
const VIBRATE = { lock: 15, lot: 20, coll: [20, 40, 20], refused: [10, 30, 10, 30, 10] };
function feedback(kind) {
  // La vibration n'existe pas sur iPhone (Safari) : le son et l'animation suffisent seuls.
  if (settings.vibrate && navigator.vibrate) navigator.vibrate(VIBRATE[kind] ?? 20);
  if (settings.sound && kind === 'lot') beep([880]);
  if (settings.sound && kind === 'coll') beep([660, 990]);
}

// ------------------------------------------------------------ Image officielle dans le cadre
// Une fois la carte reconnue, son image officielle (haute définition) prend la place de la
// carte filmée, à la même taille : c'est là qu'on vérifie la version. Appui long = la caméra.
let refId = null;
function showRef(card) {
  const img = $('ref-img');
  if (card.cmOnly) {
    // Pas d'image officielle : on laisse voir la carte filmée, avec l'étiquette de la version
    refId = card.id;
    $('guide').classList.remove('has-ref');
    renderRefTag();
    return;
  }
  if (refId !== card.id) {
    refId = card.id;
    img.src = imgUrl(card.id, '200w');
    const hi = new Image();
    hi.src = imgUrl(card.id, 'in_1000x1000');
    hi.decode().then(() => {
      if (refId === card.id) img.src = hi.src;
    }).catch(() => {});
  }
  $('guide').classList.add('has-ref');
  renderRefTag();
}
function hideRef() {
  refId = null;
  $('guide').classList.remove('has-ref');
  $('ref-tag').hidden = true;
}
/** Étiquette en haut de l'image : la version, ou « ✓ Dans le lot ×2 » après un ajout. */
function renderRefTag() {
  const tag = $('ref-tag');
  const card = current?.card;
  if (!card || !refId) {
    tag.hidden = true;
    return;
  }
  tag.className = 'ref-tag';
  if (added?.id === card.id) {
    tag.classList.add('added');
    tag.textContent = `✓ ${getMode() === 'coll' ? 'Dans ta collection' : 'Dans le lot'} ×${qtyIn(card.id)}`;
  } else if (variantsOf(card).length > 1) {
    tag.classList.toggle('ambiguous', needsChoice());
    tag.textContent = card.variant || 'Normale';
  } else {
    tag.hidden = true;
    return;
  }
  tag.hidden = false;
}
function shake(el) {
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

// ------------------------------------------------------------ Bouton d'ajout et consignes
function renderAddButton() {
  const btn = $('btn-add');
  const card = shownCard();
  const coll = getMode() === 'coll';
  btn.classList.remove('choose', 'again');
  let label;
  if (!card || !canAdd()) {
    label = 'Vise une carte';
    btn.disabled = true;
  } else {
    btn.disabled = false;
    if (needsChoice()) {
      label = 'Choisis la version en bas';
      btn.classList.add('choose');
    } else if (added?.id === card.id) {
      label = `+1 exemplaire (×${qtyIn(card.id)})`;
      btn.classList.add('again');
    } else label = coll ? 'Ajouter à ma collection' : 'Ajouter au lot';
  }
  $('add-label').textContent = label;
}

function renderHint() {
  const coll = getMode() === 'coll';
  if (scan === 'tentative') setBandHint('Analyse…');
  else if (scan === 'locked' || pinned?.manual) {
    const card = shownCard();
    if (card && added?.id === card.id) setBandHint('Déjà ajoutée', 'Retire la carte pour scanner la suivante, ou touche « +1 exemplaire »');
    else setBandHint(coll ? 'Double tap sur l\'image : dans ta collection' : 'Double tap sur l\'image : dans le lot', 'Appui long sur l\'image : voir la caméra');
  } else setBandHint('Place la carte dans le cadre');
}

function refresh() {
  $('result').classList.toggle('stale', !canAdd() && Boolean(shownCard()));
  renderAddButton();
  renderRefTag();
  renderHint();
}

// ------------------------------------------------------------ Ajout (toujours volontaire)
function nudge(msg, el) {
  feedback('refused');
  if (el) shake(el);
  toast(msg);
}

/** Ajoute la carte affichée au lot ou à la collection, selon le mode. `how` : 'tap' ou 'button'. */
function addCurrent(how) {
  const now = performance.now();
  if (now - lastAddAt < 600) return; // un triple tap nerveux ne compte qu'une fois
  const card = shownCard();
  if (!card || !canAdd()) {
    nudge('Vise la carte à ajouter : le cadre doit passer au vert');
    return;
  }
  if (needsChoice()) {
    shakeVersions();
    nudge('Plusieurs versions ont la même illustration : touche la bonne en bas');
    return;
  }
  // Une même carte physique ne s'ajoute qu'une fois par double tap ; le bouton « +1 » en ajoute d'autres.
  if (how === 'tap' && added?.id === card.id) {
    nudge('Déjà ajoutée : retire la carte, ou touche « +1 exemplaire »', $('ref-tag'));
    return;
  }
  lastAddAt = now;
  const coll = getMode() === 'coll';
  let undo;
  if (coll) {
    collectFromScan(card.id);
    undo = () => uncollect(card.id);
  } else {
    const key = addToLot(card.id, 'manual');
    undo = () => undoAdd(key);
  }
  added = { id: card.id };
  feedback(coll ? 'coll' : 'lot');
  const guide = $('guide');
  guide.classList.remove('flash');
  void guide.offsetWidth; // relance l'animation
  guide.classList.add('flash');
  const r = refPrice(card.id, settings.basis);
  const fromRef = refId && !card.cmOnly; // sans image officielle, rien ne s'envole depuis le cadre
  flyToDest(fromRef ? $('ref-img') : null, fromRef ? $('ref-img').currentSrc || imgUrl(card.id, '200w') : imgUrl(card.id, '200w'), r.eur != null ? `+${fmtEur(r.eur)}` : '');
  refresh();
  toast(`${coll ? 'Dans ta collection' : 'Dans le lot'} : ${card.name} ${card.num}`, {
    label: 'Annuler',
    fn: () => {
      undo();
      added = null;
      refresh();
    },
  });
}

/**
 * Versions à l'illustration identique (tampon Finalist / Participant, Judge Pack, réimpression...) :
 * leurs scores sont quasi égaux et l'image ne permet pas de trancher. On affiche alors la version
 * la moins chère, en général la plus courante (et une estimation prudente), et on propose les
 * autres en vignettes. Si l'écart de prix compte (plus de 1 € et plus de 25 %), il faut choisir
 * la version avant de pouvoir ajouter.
 */
const SAME_ART_DELTA = 0.02;
/** Versions du même numéro que seul Cardmarket connaît : jamais reconnues par la caméra (pas d'image). */
const cmOnlyOf = (card) => (state.byNum.get(card.num) || []).filter((c) => c.cmOnly);

function preferCommon(best, top) {
  const card = state.byId.get(best.id);
  const twins = top.filter((t) => t.score >= best.score - SAME_ART_DELTA && state.byId.get(t.id)?.num === card.num);
  // Une Treasure Rare française (par exemple) ne peut pas être reconnue : elle compte comme une
  // version possible de la carte vue, pour que le choix soit demandé si les prix s'écartent.
  const extra = cmOnlyOf(card);
  if (twins.length + extra.length < 2) return { card, ambiguous: false, needsChoice: false };
  const price = (id) => refPrice(id, settings.basis).eur;
  const prices = [...twins.map((t) => t.id), ...extra.map((c) => c.id)].map(price).filter((v) => v != null);
  // Par défaut, la moins chère des versions que la caméra peut voir (jamais une version sans image)
  const cheapest = twins.length ? twins.reduce((a, b) => ((price(b.id) ?? Infinity) < (price(a.id) ?? Infinity) ? b : a)) : best;
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const needs = prices.length >= 2 && hi - lo > 1 && hi > lo * 1.25;
  return { card: state.byId.get(cheapest.id), ambiguous: true, needsChoice: needs };
}

function pickVersion(card) {
  pinned = { card, fromNum: seenNum ?? card.num, manual: pinned?.manual ?? false };
  current = { ...(current || {}), card, ambiguous: false };
  if (navigator.vibrate && settings.vibrate) navigator.vibrate(10);
  display();
}

function display() {
  if (!current?.card) return;
  showResult(current.card);
  renderVersions(current.card, current.alts, current.ambiguous && !pinned, pickVersion);
  showRef(current.card);
  refresh();
}

function handle(res) {
  const r = tracker.update(res.top);
  scan = r.state;
  document.getElementById('app').dataset.scan = r.state;
  const guide = $('guide');
  guide.classList.toggle('locked', r.state === 'locked');
  guide.classList.toggle('tentative', r.state === 'tentative');
  if (settings.debug) {
    const c = r.best && state.byId.get(r.best.id);
    $('debug').textContent = `${r.state}  score ${r.best?.score?.toFixed(3) ?? '-'}  marge ${r.margin?.toFixed(3) ?? '-'}\n${c ? `${c.num} ${c.name} ${c.variant}` : ''}\n${res.inferMs.toFixed(0)} ms (total ${res.totalMs.toFixed(0)} ms)`;
  }
  if (r.state === 'locked' && state.byId.get(r.best.id)) {
    lastLockAt = performance.now();
    const { card, ambiguous, needsChoice: needs } = preferCommon(r.best, res.top);
    const same = card.num === seenNum; // toujours la même carte dans le cadre
    if (!same) added = null; // une autre carte est arrivée dans le cadre
    seenNum = card.num;
    if (pinned && card.num !== pinned.fromNum && card.num !== pinned.card.num) pinned = null;
    const shown = pinned?.card || card;
    if (r.isNew && !pinned) feedback('lock');
    // Les vignettes de versions s'accumulent tant que la carte reste là : la liste ne change pas sous le doigt
    const alts = [...new Set([...(same && current?.alts ? current.alts : []), r.best.id, ...cmOnlyOf(card).map((c) => c.id), ...r.alts])].slice(0, 8);
    current = { card: shown, ambiguous: ambiguous && !pinned, needsChoice: needs, alts };
    display();
    return;
  }
  if (r.state === 'none' && tracker.armed) {
    // Cadre vide depuis un instant : la carte a été retirée
    if (!pinned?.manual) pinned = null;
    added = null;
    seenNum = null;
    if (!pinned) hideRef();
  }
  refresh();
}

const canScan = () => ready && !paused && !viewsOpen() && camera.alive && document.visibilityState === 'visible';

// La caméra est coupée quand elle ne sert pas : pause, appli en arrière-plan, ou autre écran
// consulté plus de 15 s (collection, lot...). Un coup d'œil rapide à une fiche ne la coupe pas,
// pour ne pas attendre son redémarrage au retour.
const VIEW_IDLE_MS = 15_000;
let viewTimer = null;
const cameraWanted = () => ready && !paused && document.visibilityState === 'visible' && !(viewsOpen() && viewTimer === 'stopped');
function syncCamera() {
  if (cameraWanted()) {
    if (!camera.alive) startCamera();
  } else camera.stop();
}

async function tick() {
  if (!canScan()) {
    setTimeout(tick, 250);
    return;
  }
  const t0 = performance.now();
  const img = camera.grab(state.manifest.model);
  if (img) {
    try {
      handle(await recognizer.query(img));
    } catch (e) {
      console.error(e);
    }
  }
  // ~8 analyses par seconde au maximum : inutile d'aller plus vite, et ça ménage la batterie.
  const wait = Math.max(0, 120 - (performance.now() - t0));
  setTimeout(() => requestAnimationFrame(tick), wait);
}

let starting = null;
function startCamera() {
  starting ??= startCameraNow().finally(() => {
    starting = null;
  });
  return starting;
}
async function startCameraNow() {
  const err = $('cam-error');
  try {
    await camera.start();
    err.hidden = true;
    $('btn-torch').hidden = !camera.torchSupported;
    $('btn-torch').classList.toggle('on', camera.torch);
    if (!cameraWanted()) camera.stop(); // mise en pause ou appli quittée pendant le démarrage
  } catch (e) {
    const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
    err.replaceChildren(
      Object.assign(document.createElement('strong'), { textContent: denied ? 'Accès à la caméra refusé' : 'Caméra indisponible' }),
      Object.assign(document.createElement('span'), {
        textContent: denied
          ? "Autorise la caméra pour ce site dans les réglages du navigateur, puis réessaie. La recherche manuelle reste disponible."
          : `${e?.message || e}. La recherche manuelle reste disponible.`,
      }),
      Object.assign(document.createElement('button'), { className: 'btn primary', textContent: 'Réessayer', onclick: startCamera }),
    );
    err.hidden = false;
  }
}

// ------------------------------------------------------------ Interface
function wireUi() {
  $('btn-add').addEventListener('click', () => addCurrent('button'));
  // Sur l'image de la caméra : double tap = ajouter, appui long = voir la caméra sous l'image officielle
  let lastTap = 0;
  let downAt = 0;
  let peekTimer = null;
  const guide = $('guide');
  const endPeek = () => {
    clearTimeout(peekTimer);
    guide.classList.remove('peek');
  };
  $('stage').addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, .cam-error, .paused, .vband')) return;
    downAt = performance.now();
    peekTimer = setTimeout(() => guide.classList.add('peek'), 220);
  });
  $('stage').addEventListener('pointerup', (e) => {
    endPeek();
    if (e.target.closest('button, .cam-error, .paused, .vband')) return;
    const now = performance.now();
    if (now - downAt > 300) {
      lastTap = 0; // appui long : pas un tap
      return;
    }
    if (now - lastTap < 350) {
      lastTap = 0;
      addCurrent('tap');
    } else lastTap = now;
  });
  $('stage').addEventListener('pointercancel', endPeek);
  $('stage').addEventListener('pointerleave', endPeek);
  $('stage').addEventListener('contextmenu', (e) => e.preventDefault());
  $('result-head').addEventListener('click', () => {
    const card = shownCard();
    if (card) openDetail(card);
  });
  $('dest-open').addEventListener('click', openDest);
  document.querySelectorAll('.mode-seg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('btn-collection').addEventListener('click', openCollection);
  $('btn-search').addEventListener('click', () =>
    openSearch((card) => {
      pinned = { card, fromNum: card.num, manual: true };
      current = { card, ambiguous: false, needsChoice: false, alts: [] };
      display();
      openDetail(card);
    }),
  );
  $('btn-settings').addEventListener('click', () => openSettings({ onChange: settingChanged, info: () => engineInfo }));
  $('btn-pause').addEventListener('click', () => setPaused(!paused));
  $('paused').addEventListener('click', () => setPaused(false));
  $('btn-torch').addEventListener('click', async () => {
    try {
      await camera.setTorch(!camera.torch);
      $('btn-torch').classList.toggle('on', camera.torch);
    } catch {
      toast('Lampe indisponible');
    }
  });
  document.addEventListener('visibilitychange', () => {
    syncCamera();
    if (document.visibilityState === 'visible') checkForUpdate();
  });
  $('debug').hidden = !settings.debug;
  onViews((n) => {
    tracker?.reset();
    if (n > 0 && viewTimer == null) {
      viewTimer = setTimeout(() => {
        viewTimer = 'stopped';
        syncCamera();
      }, VIEW_IDLE_MS);
    } else if (n === 0) {
      if (typeof viewTimer === 'number') clearTimeout(viewTimer);
      viewTimer = null;
      syncCamera();
    }
  });
  onLot(refresh);
  onCollection(refresh);
  onMode((m, prev) => {
    added = null; // changer de destination autorise à nouveau le double tap
    renderBar();
    refresh();
    if (m === 'coll') toast('Mode Collection : le double tap range la carte dans ta collection');
    else if (prev === 'coll' && session.adds.length) {
      const s = sessionTotals();
      toast(`Session : ${s.count} carte${s.count > 1 ? 's' : ''} ajoutée${s.count > 1 ? 's' : ''} à ta collection (+${fmtEur(s.eur)})`, { label: 'Voir', fn: openSession });
    } else toast('Mode Prix : le double tap ajoute la carte au lot');
  });
  renderBar();
  refresh();
}

function setPaused(p) {
  paused = p;
  $('paused').hidden = !p;
  $('btn-pause').classList.toggle('on', p);
  syncCamera();
}

function settingChanged(k) {
  if (k === 'basis') {
    refreshResultPrice();
    renderBar();
    if (current) renderVersions(current.card, current.alts, current.ambiguous && !pinned, pickVersion);
  }
  if (k === 'debug') $('debug').hidden = !settings.debug;
}
onSettings((k) => settingChanged(k));

// ------------------------------------------------------------ Mise à jour (appli restée ouverte)
// Au retour sur l'appli : nouvelle version publiée, ou nouveaux prix depuis l'ouverture ?
// On propose de recharger (le modèle reste en cache, c'est rapide).
let lastCheck = Date.now();
async function checkForUpdate() {
  if (!state.manifest || Date.now() - lastCheck < 10 * 60_000 || navigator.onLine === false) return;
  lastCheck = Date.now();
  try {
    const [html, man] = await Promise.all([
      fetch(url('./?fresh=1'), { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')),
      fetch(url('data/manifest.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
    ]);
    const cur = document.querySelector('script[type="module"][src*="assets/index-"]')?.getAttribute('src')?.match(/index-[\w-]+\.js/)?.[0];
    const next = html.match(/assets\/(index-[\w-]+\.js)/)?.[1];
    const newApp = Boolean(cur && next && cur !== next);
    const newPrices = Boolean(man?.builtAt && man.builtAt !== state.manifest.builtAt);
    if (newApp || newPrices) {
      toast(newApp ? "Nouvelle version de l'appli disponible" : 'Nouveaux prix disponibles', { label: 'Recharger', fn: () => location.reload() }, 12_000);
    }
  } catch {
    // hors ligne : on réessaiera au prochain retour
  }
}

/** Prévient si les prix ont plus de 60 h (mise à jour de la nuit en échec). */
function warnStalePrices() {
  const old = ['cm', 'tcg'].filter(isStale);
  if (!old.length) return;
  const names = { cm: 'Cardmarket', tcg: 'TCGplayer' };
  toast(`Prix ${old.map((s) => `${names[s]} du ${fmtShortDate(state.asOf[s])}`).join(', ')} : la mise à jour quotidienne n'a pas eu lieu, prudence.`, null, 8000);
}

// ------------------------------------------------------------ Démarrage
async function boot() {
  registerSW();
  onStorageError(() => {
    toast("Impossible d'enregistrer sur ce téléphone (stockage plein ou navigation privée) : tes ajouts seront perdus en fermant l'appli. Sauvegarde ta collection dans un fichier.",
      { label: 'Ma collection', fn: openCollection }, 15_000);
  });
  checkStorage();
  // Demande au navigateur de ne pas effacer les données de l'appli (collection, lots, modèle en cache)
  requestPersistence();
  wireUi();
  try {
    bootStep('Chargement des données…', 0.03);
    await loadManifest();
    await loadCatalog();
    migrateCmOnlyIds();
    renderBar();
  } catch (e) {
    $('boot').classList.add('error');
    bootStep(`Impossible de charger les données : ${e.message}`);
    $('boot-note').textContent = 'Vérifie ta connexion, puis réessaie.';
    $('boot-note').after(retryButton());
    return;
  }
  const m = state.manifest;
  try {
    if (!m.files.index) throw new Error("l'index de reconnaissance n'est pas encore construit");
    const prog = { model: 0, index: 0 };
    const upd = () => bootStep('Téléchargement du modèle de reconnaissance…', 0.05 + 0.85 * (0.85 * prog.model + 0.15 * prog.index));
    const [model, index] = await Promise.all([
      fetchWithProgress(url(m.model.file), (p) => { prog.model = p; upd(); }),
      fetchWithProgress(url(m.files.index), (p) => { prog.index = p; upd(); }),
    ]);
    bootStep('Préparation de la reconnaissance…', 0.93);
    recognizer = new Recognizer();
    const init = await recognizer.init({ cfg: m.model, model, index });
    engineInfo = `${init.count} cartes indexées, ${init.threads} fil(s), 1re analyse ${Math.round(init.warmupMs)} ms`;
    tracker = new Tracker(state.byId, thresholds);
    ready = true;
  } catch (e) {
    console.error(e);
    toast(`Reconnaissance indisponible : ${e.message}. La recherche manuelle fonctionne.`);
  }
  bootStep('Ouverture de la caméra…', 1);
  hideBoot();
  warnStalePrices();
  if (ready) {
    await startCamera();
    tick();
  } else {
    $('cam-error').hidden = false;
    $('cam-error').replaceChildren(
      Object.assign(document.createElement('span'), { textContent: 'Reconnaissance indisponible pour le moment (connexion ?). La recherche (loupe) fonctionne.' }),
      retryButton(),
    );
  }
}

boot();
