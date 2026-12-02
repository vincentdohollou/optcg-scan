// Caméra, cadre de visée et capture de la zone de la carte.
// La découpe doit rester cohérente avec pipeline/lib/image-node.mjs (regionToPixels).
import { CARD_ASPECT, insetRect } from '../../shared/preprocess.js';

export class Camera {
  constructor(video, guide, stage) {
    this.video = video;
    this.guide = guide;
    this.stage = stage;
    this.stream = null;
    this.track = null;
    this.torch = false;
    this.canvas = document.createElement('canvas');
    this.mid = document.createElement('canvas');
    new ResizeObserver(() => this.layoutGuide()).observe(stage);
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Ce navigateur ne donne pas accès à la caméra (il faut une page en HTTPS).");
    this.stop();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    this.track = this.stream.getVideoTracks()[0];
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    await new Promise((r) => (this.video.videoWidth ? r() : this.video.addEventListener('loadedmetadata', r, { once: true })));
    try {
      const caps = this.track.getCapabilities?.() || {};
      const adv = [];
      if (caps.focusMode?.includes('continuous')) adv.push({ focusMode: 'continuous' });
      if (adv.length) await this.track.applyConstraints({ advanced: adv });
    } catch {
      // réglages facultatifs
    }
    this.layoutGuide();
    // Nouveau flux : la lampe est éteinte, on la rallume si elle l'était avant l'arrêt
    if (this.torch) {
      this.torch = false;
      await this.setTorch(true).catch(() => {});
    }
    return this;
  }

  /** Coupe la caméra (pause, appli en arrière-plan, écran consulté longtemps) : batterie et chaleur. */
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
  }

  get alive() {
    return this.track?.readyState === 'live';
  }

  get torchSupported() {
    return Boolean(this.track?.getCapabilities?.().torch);
  }

  async setTorch(on) {
    if (!this.torchSupported) return false;
    await this.track.applyConstraints({ advanced: [{ torch: on }] });
    this.torch = on;
    return true;
  }

  /**
   * Dimensionne le cadre au format d'une carte, le plus grand possible dans la zone caméra,
   * au-dessus de la bande du bas (versions, consignes) qui reste toujours réservée : le cadre
   * ne bouge pas quand une carte est reconnue, sinon la découpe changerait sous la carte.
   * Largeur limitée à 70 % de l'écran pour laisser la place aux boutons sur le côté.
   */
  layoutGuide() {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    if (!W || !H) return;
    const band = parseFloat(getComputedStyle(this.stage).getPropertyValue('--band-h')) || 0;
    const top = 12;
    const avail = Math.max(120, H - band - top);
    let h = avail * 0.94;
    let w = h * CARD_ASPECT;
    if (w > W * 0.7) {
      w = W * 0.7;
      h = w / CARD_ASPECT;
    }
    this.guide.style.width = `${Math.round(w)}px`;
    this.guide.style.height = `${Math.round(h)}px`;
    this.guide.style.top = `${Math.round(top + avail / 2)}px`;
  }

  /** Rectangle du cadre en coordonnées de l'image vidéo (la vidéo est affichée en object-fit: cover). */
  guideRect() {
    const v = this.video;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh) return null;
    const vb = v.getBoundingClientRect();
    const gb = this.guide.getBoundingClientRect();
    const scale = Math.max(vb.width / vw, vb.height / vh);
    const offX = (vb.width - vw * scale) / 2;
    const offY = (vb.height - vh * scale) / 2;
    return {
      x: (gb.left - vb.left - offX) / scale,
      y: (gb.top - vb.top - offY) / scale,
      w: gb.width / scale,
      h: gb.height / scale,
    };
  }

  /** Pixels RGBA (taille d'entrée du modèle) de la zone de la carte. */
  grab(cfg) {
    const rect = this.guideRect();
    if (!rect) return null;
    const r = insetRect(rect.x, rect.y, rect.w, rect.h, cfg.inset);
    const W = cfg.inputW;
    const H = cfg.inputH;
    const out = this.canvas;
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (r.w > W * 2.5) {
      // Réduction en deux étapes : moins de crénelage, plus proche du redimensionnement du pipeline.
      const mid = this.mid;
      mid.width = W * 2;
      mid.height = H * 2;
      const mctx = mid.getContext('2d');
      mctx.imageSmoothingEnabled = true;
      mctx.imageSmoothingQuality = 'high';
      mctx.drawImage(this.video, r.x, r.y, r.w, r.h, 0, 0, W * 2, H * 2);
      ctx.drawImage(mid, 0, 0, W * 2, H * 2, 0, 0, W, H);
    } else {
      ctx.drawImage(this.video, r.x, r.y, r.w, r.h, 0, 0, W, H);
    }
    return ctx.getImageData(0, 0, W, H);
  }
}
