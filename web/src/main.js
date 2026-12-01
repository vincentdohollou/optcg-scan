// Point d'entrée : chargement, caméra, boucle de reconnaissance, câblage de l'interface.
import { Camera } from './camera.js';
import { openCollection } from './collection.js';
import { Recognizer, Tracker } from './scanner.js';
import { loadCatalog, loadManifest, priceLabel, refPrice, state, url } from './data.js';
import { addToLot, onSettings, settings, undoAdd } from './store.js';
import {
  currentShown, onViews, openDetail, openLot, openSearch, openSettings, refreshResultPrice,
  renderLotBar, showResult, toast, viewsOpen,
} from './ui.js';

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------ Chargement
function bootStep(text, progress) {
  $('boot-step').textContent = text;
  if (progress != null) $('boot-bar').style.width = `${Math.round(Math.min(1, progress) * 100)}%`;
}
function hideBoot() {
  $('boot').hidden = true;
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

// ------------------------------------------------------------ Reconnaissance
const camera = new Camera($('video'), $('guide'), $('stage'));
let recognizer = null;
let tracker = null;
let ready = false;
let paused = false;
let engineInfo = '';
let pinned = null; // { card, fromNum } : version choisie à la main pour la carte présente
let seenNum = null; // numéro de la carte actuellement reconnue
let audio = null;

const thresholds = () => {
  const t = state.manifest.thresholds;
  const o = Number(settings.showOffset) || 0;
  return { show: t.show + o, lock: t.lock + o, high: t.high + o, margin: t.margin };
};

function feedback(kind) {
  if (settings.vibrate && navigator.vibrate) navigator.vibrate(kind === 'add' ? [20, 40, 20] : 25);
  if (kind === 'add' && settings.sound) {
    try {
      audio ??= new AudioContext();
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.08, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.12);
      o.connect(g).connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + 0.13);
    } catch {
      // son indisponible
    }
  }
}

function setHint(text) {
  $('hint').textContent = text;
}

function pickAlt(card) {
  pinned = { card, fromNum: seenNum };
  display(card, []);
}

function display(card, alts, ambiguous = false) {
  showResult(card, { alts: alts.filter((id) => id !== card.id), onPickAlt: pickAlt, ambiguous });
  if (!$('price-tag').hidden) showTag(card);
}

// ------------------------------------------------------------ Prix posé sur la carte filmée
function showTag(card) {
  $('price-tag-value').textContent = priceLabel(card.id, settings.basis);
  $('price-tag-name').textContent = [card.name, card.variant].filter(Boolean).join(' · ');
  $('price-tag').hidden = false;
}
function hideTag() {
  $('price-tag').hidden = true;
}

// ------------------------------------------------------------ Ajout au lot (toujours volontaire)
let addedTimer = null;
function addCurrent() {
  const card = state.byId.get(currentShown());
  if (!card) {
    toast('Vise d\'abord une carte');
    return;
  }
  const key = addToLot(card.id, 'manual');
  feedback('add');
  const btn = $('btn-add');
  btn.classList.add('added');
  $('add-label').textContent = 'Ajouté au lot';
  clearTimeout(addedTimer);
  addedTimer = setTimeout(() => {
    btn.classList.remove('added');
    refreshResultPrice();
  }, 900);
  const guide = $('guide');
  guide.classList.remove('flash');
  void guide.offsetWidth; // relance l'animation
  guide.classList.add('flash');
  toast(`Ajouté : ${card.name} ${card.num} (${priceLabel(card.id, settings.basis)})`, { label: 'Annuler', fn: () => undoAdd(key) });
}

/**
 * Versions à l'illustration identique (tampon Finalist / Participant, Judge Pack, réimpression...) :
 * leurs scores sont quasi égaux et l'image ne permet pas de trancher. On affiche alors la version
 * la moins chère, en général la plus courante (et une estimation prudente), et on propose les
 * autres en vignettes.
 */
const SAME_ART_DELTA = 0.02;
function preferCommon(best, top) {
  const card = state.byId.get(best.id);
  const twins = top.filter((t) => t.score >= best.score - SAME_ART_DELTA && state.byId.get(t.id)?.num === card.num);
  if (twins.length < 2) return { card, ambiguous: false };
  const price = (id) => refPrice(id, settings.basis).eur ?? Infinity;
  const cheapest = twins.reduce((a, b) => (price(b.id) < price(a.id) ? b : a));
  return { card: state.byId.get(cheapest.id), ambiguous: true };
}

function handle(res) {
  const r = tracker.update(res.top);
  const guide = $('guide');
  guide.classList.toggle('locked', r.state === 'locked');
  guide.classList.toggle('tentative', r.state === 'tentative');
  if (settings.debug) {
    const c = r.best && state.byId.get(r.best.id);
    $('debug').textContent = `${r.state}  score ${r.best?.score?.toFixed(3) ?? '-'}  marge ${r.margin?.toFixed(3) ?? '-'}\n${c ? `${c.num} ${c.name} ${c.variant}` : ''}\n${res.inferMs.toFixed(0)} ms (total ${res.totalMs.toFixed(0)} ms)`;
  }
  if (r.state === 'locked') {
    if (!state.byId.get(r.best.id)) return;
    const { card, ambiguous } = preferCommon(r.best, res.top);
    seenNum = card.num;
    if (pinned && card.num !== pinned.fromNum && card.num !== pinned.card.num) pinned = null;
    const shown = pinned?.card || card;
    const alts = [r.best.id, ...r.alts];
    if (r.isNew && !pinned) feedback('lock');
    display(shown, alts, ambiguous && !pinned);
    showTag(shown);
    setHint('Double tap ou bouton pour ajouter');
  } else if (r.state === 'tentative') {
    setHint('Analyse…');
  } else {
    if (tracker.armed) {
      pinned = null;
      hideTag();
    }
    setHint('Place la carte dans le cadre');
  }
}

const canScan = () => ready && !paused && !viewsOpen() && camera.alive && document.visibilityState === 'visible';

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

async function startCamera() {
  const err = $('cam-error');
  try {
    await camera.start();
    err.hidden = true;
    $('btn-torch').hidden = !camera.torchSupported;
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
  $('btn-add').addEventListener('click', addCurrent);
  // Double tap sur l'image de la caméra = ajouter la carte affichée en haut
  let lastTap = 0;
  $('stage').addEventListener('pointerup', (e) => {
    if (e.target.closest('button, .cam-error, .paused')) return;
    const now = performance.now();
    if (now - lastTap < 350) {
      lastTap = 0;
      addCurrent();
    } else lastTap = now;
  });
  $('result-thumb').addEventListener('click', () => {
    const card = state.byId.get(currentShown());
    if (card) openDetail(card);
  });
  $('lot-open').addEventListener('click', openLot);
  $('btn-collection').addEventListener('click', openCollection);
  $('btn-search').addEventListener('click', () =>
    openSearch((card) => {
      pinned = { card, fromNum: null };
      hideTag();
      display(card, []);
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
    if (document.visibilityState === 'visible' && ready && !camera.alive) startCamera();
  });
  $('debug').hidden = !settings.debug;
  onViews(() => tracker?.reset());
  renderLotBar();
}

function setPaused(p) {
  paused = p;
  $('paused').hidden = !p;
  $('btn-pause').classList.toggle('on', p);
}

function settingChanged(k) {
  if (k === 'basis') {
    refreshResultPrice();
    renderLotBar();
    const card = state.byId.get(currentShown());
    if (card && !$('price-tag').hidden) showTag(card);
  }
  if (k === 'debug') $('debug').hidden = !settings.debug;
}
onSettings((k) => settingChanged(k));

// ------------------------------------------------------------ Démarrage
async function boot() {
  registerSW();
  wireUi();
  try {
    bootStep('Chargement des données…', 0.03);
    await loadManifest();
    await loadCatalog();
    renderLotBar();
  } catch (e) {
    $('boot').classList.add('error');
    bootStep(`Impossible de charger les données : ${e.message}`);
    $('boot-note').textContent = 'Vérifie ta connexion puis recharge la page.';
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
  if (ready) {
    await startCamera();
    tick();
  } else {
    $('cam-error').hidden = false;
    $('cam-error').textContent = 'Reconnaissance indisponible pour le moment. Utilise la recherche (loupe).';
  }
}

boot();
