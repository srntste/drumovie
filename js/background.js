// 背景を自然に暗くする。暗くするのは背景だけで、明るさを掛け算で落とす（色味は変えない）。
// 固定モード：なぞった範囲（ドラムと自分）の外側を、広くぼかした境目で暗くする＋人物の切り抜きで腕などを守る
// POVモード：周辺減光＋奥行き推定で奥の壁・床だけ暗くする（奥行きが使えなければ周辺減光だけ）
import { FilesetResolver, ImageSegmenter } from '../vendor/mediapipe/vision_bundle.mjs';
import { depthAt } from './depth.js';

// ここの数値を試し撮り映像を見ながら調整する
export const DARK = {
  FLOOR: 0.6,            // 明るさの下限（元の60%より暗くしない＝黒つぶれさせない）
  DEFAULT_STRENGTH: 45,  // スライダーの初期値（0〜100）。控えめ
  LUMA_LOW: 0.25,        // 元の平均の明るさがこれ以下ならほとんど暗くしない
  LUMA_HIGH: 0.6,        // これ以上なら最大限（スライダーどおり）
  FEATHER: 0.10,         // 境目のぼかし幅（短辺に対する比）
  PERSON_GROW: 0.015,    // 人物の範囲を少し広げる（短辺比）
  PERSON_FEATHER: 0.02,  // 人物の境目のぼかし
  VIGNETTE_INNER: 0.35,  // 周辺減光：この半径までは暗くしない（対角線の半分＝1）
  VIGNETTE_OUTER: 1.05,  // この半径で最大
  VIGNETTE_WEIGHT: 0.7,  // 周辺減光の強さ（奥行きに対する比）
  NEAR_LO: 0.45,         // 奥行き（0=奥, 1=手前）：これより奥は背景
  NEAR_HI: 0.7,          // これより手前は暗くしない
  WARM: [14, 8, 2],      // 暗くする色（ほぼ黒。ほんの少し温かく）
  GRID_W: 90,            // 計算用の細かさ（横）
  SEG_SIZE: 256,         // 人物切り抜きの入力サイズ（長辺）
};

const WASM_BASE = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const SEG_MODEL = new URL('../models/selfie_segmenter.tflite', import.meta.url).href;

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 分離型のボックスブラー（2回で近似ガウス）
function blur(src, w, h, r) {
  r = Math.max(0, Math.round(r));
  if (!r) return src;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const pass = (a, b, horiz) => {
    const len = horiz ? w : h, lines = horiz ? h : w;
    for (let l = 0; l < lines; l++) {
      let acc = 0;
      const idx = (i) => (horiz ? l * w + i : i * w + l);
      const at = (i) => a[idx(Math.max(0, Math.min(len - 1, i)))];
      for (let i = -r; i <= r; i++) acc += at(i);
      for (let i = 0; i < len; i++) {
        b[idx(i)] = acc / (2 * r + 1);
        acc += at(i + r + 1) - at(i - r);
      }
    }
  };
  pass(src, tmp, true); pass(tmp, out, false);
  pass(out, tmp, true); pass(tmp, out, false);
  return out;
}

function dilate(src, w, h, r) {
  r = Math.max(0, Math.round(r));
  if (!r) return src;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let dy = -r; dy <= r; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= w) continue;
        const v = src[yy * w + xx]; if (v > m) m = v;
      }
    }
    out[y * w + x] = m;
  }
  return out;
}

export class Darkener {
  constructor(videoW, videoH) {
    this.mw = DARK.GRID_W;
    this.mh = Math.max(8, Math.round(DARK.GRID_W * videoH / videoW));
    this.short = Math.min(this.mw, this.mh);
    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = this.mw; this.maskCanvas.height = this.mh;
    this.maskCtx = this.maskCanvas.getContext('2d');
    this.img = this.maskCtx.createImageData(this.mw, this.mh);
    const sl = DARK.SEG_SIZE;
    this.segCanvas = document.createElement('canvas');
    this.segCanvas.width = videoW >= videoH ? sl : Math.round(sl * videoW / videoH);
    this.segCanvas.height = videoW >= videoH ? Math.round(sl * videoH / videoW) : sl;
    this.segCtx = this.segCanvas.getContext('2d', { willReadFrequently: true });
    this.polyProtect = null;
    this.vignette = this.makeVignette();
    this.segmenter = null;
    this.depthBuf = new Float32Array(this.mw * this.mh);
    this.cache = null;
  }

  async init() {
    if (this.segmenter) return;
    try {
      const fs = await FilesetResolver.forVisionTasks(WASM_BASE);
      for (const delegate of ['GPU', 'CPU']) {
        try {
          this.segmenter = await ImageSegmenter.createFromOptions(fs, {
            baseOptions: { modelAssetPath: SEG_MODEL, delegate },
            runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
          });
          break;
        } catch (e) { console.warn(`人物切り抜き (${delegate}) の初期化に失敗`, e); }
      }
    } catch (e) {
      console.warn('人物切り抜きを使えません', e);
    }
  }

  makeVignette() {
    const { mw, mh } = this;
    const v = new Float32Array(mw * mh);
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
      const dx = (x + 0.5) / mw - 0.5, dy = (y + 0.5) / mh - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) / Math.SQRT1_2; // 角で1
      v[y * mw + x] = smooth(DARK.VIGNETTE_INNER, DARK.VIGNETTE_OUTER, r);
    }
    return v;
  }

  /** なぞった範囲（正規化座標の点列）。null で消す */
  setPolygon(points) {
    this.cache = null;
    if (!points || points.length < 3) { this.polyProtect = null; return; }
    const { mw, mh } = this;
    const c = document.createElement('canvas');
    c.width = mw; c.height = mh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x * mw, p.y * mh) : ctx.moveTo(p.x * mw, p.y * mh)));
    ctx.closePath();
    ctx.fill();
    const d = ctx.getImageData(0, 0, mw, mh).data;
    const m = new Float32Array(mw * mh);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4] / 255;
    // 範囲の外側へ広くなめらかに（内側は確実に守るため、先に少し広げてからぼかす）
    const grown = dilate(m, mw, mh, this.short * DARK.FEATHER * 0.5);
    this.polyProtect = blur(grown, mw, mh, this.short * DARK.FEATHER * 0.5);
  }

  personMask(source, fr) {
    if (!this.segmenter || !source) return null;
    const sc = this.segCanvas;
    try {
      this.segCtx.drawImage(source, fr.x, fr.y, fr.w, fr.h, 0, 0, sc.width, sc.height);
      const res = this.segmenter.segment(sc);
      const mask = res.confidenceMasks && res.confidenceMasks[0];
      if (!mask) { res.close && res.close(); return null; }
      const f = mask.getAsFloat32Array();
      const sw = mask.width, sh = mask.height;
      const { mw, mh } = this;
      const g = new Float32Array(mw * mh);
      // 細かい格子へ（各セル内の最大値＝少しでも人物なら守る）
      for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
        let m = 0;
        const x0 = Math.floor(x * sw / mw), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sw / mw));
        const y0 = Math.floor(y * sh / mh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sh / mh));
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const v = f[yy * sw + xx]; if (v > m) m = v; }
        g[y * mw + x] = smooth(0.2, 0.6, m);
      }
      res.close && res.close();
      const grown = dilate(g, mw, mh, this.short * DARK.PERSON_GROW);
      return blur(grown, mw, mh, this.short * DARK.PERSON_FEATHER);
    } catch (e) {
      console.warn('人物切り抜きに失敗', e);
      return null;
    }
  }

  /** 暗さの格子（0..1、1 = 最大限暗くする場所） */
  darknessGrid(t, source, fr, cfg) {
    const { mw, mh } = this;
    const n = mw * mh;
    const person = this.personMask(source, fr);
    const d = new Float32Array(n);
    if (cfg.mode === 'fixed') {
      if (!this.polyProtect) return null;
      for (let i = 0; i < n; i++) d[i] = 1 - this.polyProtect[i];
    } else {
      const dep = cfg.depth && !cfg.depth.unavailable ? depthAt(cfg.depth, t, this.depthBuf) : null;
      for (let i = 0; i < n; i++) {
        const vig = this.vignette[i] * DARK.VIGNETTE_WEIGHT;
        if (dep) {
          const near = smooth(DARK.NEAR_LO, DARK.NEAR_HI, dep[i]);
          d[i] = Math.max(vig * (1 - near), 1 - near);
        } else d[i] = vig;
      }
    }
    if (person) for (let i = 0; i < n; i++) d[i] *= 1 - person[i];
    return cfg.mode === 'pov' ? blur(d, mw, mh, this.short * DARK.FEATHER * 0.3) : d;
  }

  /** 平均の明るさ（0..1）から自動の強さ */
  static autoFactor(luma) {
    if (luma == null) return 1;
    return smooth(DARK.LUMA_LOW, DARK.LUMA_HIGH, luma);
  }

  /**
   * ctx の fr に描かれた映像を暗くする。
   * @param cfg { enabled, mode, strength(0..100), luma, depth }
   */
  apply(ctx, fr, t, cfg) {
    if (!cfg.enabled) return;
    const amount = (cfg.strength / 100) * Darkener.autoFactor(cfg.luma) * (1 - DARK.FLOOR);
    if (amount <= 0.001) return;
    // 人物の切り抜きは、ctx にすでに描かれている映像から行う
    const grid = this.darknessGrid(t, ctx.canvas, fr, cfg);
    if (!grid) return;
    const px = this.img.data;
    const [r, g, b] = DARK.WARM;
    for (let i = 0; i < grid.length; i++) {
      px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b;
      px[i * 4 + 3] = Math.round(255 * amount * Math.max(0, Math.min(1, grid[i])));
    }
    this.maskCtx.putImageData(this.img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.maskCanvas, fr.x, fr.y, fr.w, fr.h);
    ctx.restore();
  }
}
