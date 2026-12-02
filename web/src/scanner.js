// Pilotage du worker de reconnaissance et logique de "verrouillage" d'une carte.

export class Recognizer {
  constructor() {
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.pending = new Map();
    this.seq = 0;
    this.worker.onmessage = ({ data }) => {
      const p = this.pending.get(data.reqId);
      if (!p) return;
      this.pending.delete(data.reqId);
      if (data.ok) p.resolve(data);
      else p.reject(new Error(data.error));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'Erreur du worker'));
      this.pending.clear();
    };
  }

  call(msg, transfer = []) {
    const reqId = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      this.worker.postMessage({ ...msg, reqId }, transfer);
    });
  }

  init({ cfg, model, index }) {
    return this.call({ type: 'init', cfg, model, index }, [model, index]);
  }

  query(imageData, k = 12) {
    const buf = imageData.data.buffer;
    return this.call({ type: 'query', pixels: buf, k }, [buf]);
  }
}

/**
 * Décide quand une carte est "reconnue" (verrouillée) à partir des résultats successifs.
 *  - aucune  : meilleur score sous le seuil d'affichage (pas de carte dans le cadre)
 *  - tentative : une carte ressort mais pas encore assez sûre
 *  - verrouillée : score très élevé, ou même numéro deux fois de suite au-dessus du seuil
 * "armed" passe à vrai quand le cadre est resté vide un instant (la carte a été retirée) :
 * on masque alors le prix posé sur l'image et on oublie la version choisie à la main.
 */
export class Tracker {
  constructor(byId, getThresholds) {
    this.byId = byId;
    this.getThresholds = getThresholds;
    this.reset();
  }

  reset() {
    this.lastNum = null;
    this.numStreak = 0;
    this.noneSince = performance.now();
    this.armed = true;
    this.lockedId = null;
  }

  update(top) {
    const th = this.getThresholds();
    const now = performance.now();
    const best = top[0];
    if (!best || best.score < th.show) {
      this.noneSince ??= now;
      if (now - this.noneSince >= 450) {
        this.armed = true;
        this.lockedId = null;
      }
      this.lastNum = null;
      this.numStreak = 0;
      return { state: 'none', best: best || null, margin: 0 };
    }
    this.noneSince = null;
    const card = this.byId.get(best.id);
    const num = card?.num;
    const other = top.find((t) => this.byId.get(t.id)?.num !== num);
    const margin = best.score - (other ? other.score : 0);
    this.numStreak = num === this.lastNum ? this.numStreak + 1 : 1;
    this.lastNum = num;
    const strong = best.score >= th.high && margin >= th.margin;
    const confirmed = this.numStreak >= 2 && best.score >= th.lock && margin >= th.margin * 0.5;
    if (!strong && !confirmed) return { state: 'tentative', best, margin };
    const isNew = this.lockedId !== best.id;
    this.lockedId = best.id;
    this.armed = false; // une carte est là : il faudra un cadre vide pour réarmer
    const alts = top
      .slice(1)
      .filter((t) => this.byId.get(t.id)?.num === num || t.score >= best.score - 0.05)
      .slice(0, 5)
      .map((t) => t.id);
    return { state: 'locked', best, margin, isNew, alts };
  }

}
