// 顔検出（MediaPipe Face Landmarker）。すべて端末内で実行。
import { FilesetResolver, FaceLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import { iterateFrames } from './media.js';

const WASM_BASE = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_URL = new URL('../models/face_landmarker.task', import.meta.url).href;

// 検出のしきい値は低め（見逃しより誤検出のほうが安全）
const DETECT_OPTS = {
  numFaces: 4,
  minFaceDetectionConfidence: 0.35,
  minFacePresenceConfidence: 0.35,
  minTrackingConfidence: 0.35,
  outputFaceBlendshapes: true,
  outputFacialTransformationMatrixes: false,
};

// 解析の細かさ
// - 全体検出：毎フレーム（大きい顔）
// - 追従：見つけた顔の周りを切り出して毎フレーム検出（小さい顔でも途切れにくい）
// - タイル探索：画面を分割して小さい顔（映り込み）を探す。tileEvery フレームごと
// - 細かいタイル：さらに小さい顔用（高精度のみ）
// levels: タイルの大きさ（短辺比）と、全タイルを何フレームで一巡するか（毎フレーム少しずつ調べる）
export const PRECISION = {
  standard: { maxFps: 30, longSide: 1920, levels: [{ frac: 0.6, every: 3 }, { frac: 0.32, every: 10 }, { frac: 0.18, every: 60 }] },
  high: { maxFps: 60, longSide: 1920, levels: [{ frac: 0.6, every: 1 }, { frac: 0.32, every: 4 }, { frac: 0.18, every: 15 }] },
};
const ROI_SIZE = 256;        // 追従用の切り出しの解像度
const ROI_FACTOR = 3.0;      // 顔の大きさの何倍を切り出すか
const ROI_KEEP = 20;         // 何フレーム見つからなければ追従をやめるか

let fileset = null;
async function getFileset() {
  if (!fileset) fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
  return fileset;
}

async function createLandmarker(runningMode) {
  const fs = await getFileset();
  for (const delegate of ['GPU', 'CPU']) {
    try {
      return await FaceLandmarker.createFromOptions(fs, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode,
        ...DETECT_OPTS,
      });
    } catch (e) {
      console.warn(`Face Landmarker (${delegate}) の初期化に失敗`, e);
    }
  }
  throw new Error('顔検出モデルを読み込めませんでした');
}

// 主要ランドマーク番号
const L_EYE_OUT = 263, R_EYE_OUT = 33, NOSE = 1, CHIN = 152, FOREHEAD = 10, CHEEK_R = 234, CHEEK_L = 454;

/** 1つの顔の結果を正規化座標（フレーム全体基準）の検出に変換 */
function toDetection(lm, bs, map, aspect, src) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of lm) {
    const x = map.x + p.x * map.w, y = map.y + p.y * map.h;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const P = (i) => ({ x: map.x + lm[i].x * map.w, y: map.y + lm[i].y * map.h });
  const le = P(L_EYE_OUT), re = P(R_EYE_OUT), nose = P(NOSE), chin = P(CHIN), fh = P(FOREHEAD), cr = P(CHEEK_R), cl = P(CHEEK_L);
  // 傾き（画像座標。aspect = 幅/高さ でピクセル比に直す）
  const roll = Math.atan2((le.y - re.y), (le.x - re.x) * aspect);
  const midX = (cr.x + cl.x) / 2, halfW = Math.max(1e-4, Math.abs(cl.x - cr.x) / 2);
  const yaw = Math.max(-1, Math.min(1, (nose.x - midX) / halfW * 1.6));
  const faceH = Math.max(1e-4, chin.y - fh.y);
  const pitch = Math.max(-1, Math.min(1, ((nose.y - fh.y) / faceH - 0.55) * 5));
  let blinkL = 0, blinkR = 0, jaw = 0;
  if (bs && bs.categories) {
    for (const c of bs.categories) {
      if (c.categoryName === 'eyeBlinkLeft') blinkL = c.score;
      else if (c.categoryName === 'eyeBlinkRight') blinkR = c.score;
      else if (c.categoryName === 'jawOpen') jaw = c.score;
    }
  }
  return {
    x: x0, y: y0, w: x1 - x0, h: y1 - y0,
    roll, yaw, pitch,
    blink: Math.max(blinkL, blinkR),
    jaw,
    src,
  };
}

function iou(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.w * a.h + b.w * b.h - inter + 1e-9);
}

/**
 * 動画全体を解析する。
 * @returns { frames: [{ t, dets: [...] }], fps }
 */
export async function analyzeVideo(v, { precision = 'standard', tiles = true, onProgress, signal } = {}) {
  const pr = PRECISION[precision] || PRECISION.standard;
  const scale = Math.min(1, pr.longSide / Math.max(v.width, v.height));
  const W = Math.round(v.width * scale), H = Math.round(v.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const aspect = W / H;

  const main = await createLandmarker('VIDEO');
  const tiler = tiles ? await createLandmarker('IMAGE') : null;

  // 切り出し検出用（タイル・追従共通）。正方形にして MediaPipe 内部の縮小で顔が潰れないようにする
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropCanvas.height = ROI_SIZE;
  const cctx = cropCanvas.getContext('2d');
  const makeTiles = (frac) => {
    const side = Math.round(Math.min(W, H) * frac);
    const nx = Math.max(2, Math.ceil((W - side) / (side * 0.6)) + 1);
    const ny = Math.max(2, Math.ceil((H - side) / (side * 0.6)) + 1);
    const out = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      out.push({ x: Math.round((W - side) * i / (nx - 1)), y: Math.round((H - side) * j / (ny - 1)), side });
    }
    return out;
  };
  const levels = pr.levels.map((lv) => {
    const list = makeTiles(lv.frac);
    return { list, perFrame: Math.ceil(list.length / lv.every), pos: 0 };
  });

  // 正方形の領域 (px) を切り出して検出し、フレーム全体の正規化座標で返す
  const detectCrop = (x, y, side, src) => {
    cctx.fillStyle = '#000';
    cctx.fillRect(0, 0, ROI_SIZE, ROI_SIZE);
    cctx.drawImage(canvas, x, y, side, side, 0, 0, ROI_SIZE, ROI_SIZE);
    const rt = tiler.detect(cropCanvas);
    const map = { x: x / W, y: y / H, w: side / W, h: side / H };
    return (rt.faceLandmarks || []).map((lm, i) => toDetection(lm, rt.faceBlendshapes && rt.faceBlendshapes[i], map, aspect, src));
  };
  const addUnique = (dets, list) => {
    for (const d of list) if (!dets.some((e) => iou(e, d) > 0.25)) dets.push(d);
  };

  let rois = []; // 追従中の顔 { cx, cy, size (px), miss }
  const frames = [];
  let lastTs = -1, k = 0;
  const started = performance.now();
  try {
    for await (const t of iterateFrames(v, canvas, { maxFps: pr.maxFps, signal })) {
      let ts = Math.round(t * 1000);
      if (ts <= lastTs) ts = lastTs + 1;
      lastTs = ts;
      const dets = [];
      const r = main.detectForVideo(canvas, ts);
      const full = { x: 0, y: 0, w: 1, h: 1 };
      (r.faceLandmarks || []).forEach((lm, i) => dets.push(toDetection(lm, r.faceBlendshapes && r.faceBlendshapes[i], full, aspect, 'full')));

      if (tiler) {
        // 追従：全体検出で見つからなかった顔の周りを切り出して探す
        for (const roi of rois) {
          const found = dets.some((d) => Math.abs((d.x + d.w / 2) * W - roi.cx) < roi.size * 0.6 && Math.abs((d.y + d.h / 2) * H - roi.cy) < roi.size * 0.6);
          if (found) continue;
          const side = Math.min(Math.min(W, H), Math.max(96, roi.size * ROI_FACTOR));
          const x = Math.round(Math.min(Math.max(0, roi.cx - side / 2), W - side));
          const y = Math.round(Math.min(Math.max(0, roi.cy - side / 2), H - side));
          addUnique(dets, detectCrop(x, y, side, 'roi'));
        }
        // タイル探索
        for (const lv of levels) {
          for (let n = 0; n < lv.perFrame; n++) {
            const tr = lv.list[lv.pos];
            lv.pos = (lv.pos + 1) % lv.list.length;
            addUnique(dets, detectCrop(tr.x, tr.y, tr.side, 'tile'));
          }
        }
        // 追従リスト更新
        const next = [];
        for (const d of dets) {
          const cx = (d.x + d.w / 2) * W, cy = (d.y + d.h / 2) * H, size = Math.max(d.w * W, d.h * H);
          if (!next.some((n) => Math.hypot(n.cx - cx, n.cy - cy) < n.size * 0.5)) next.push({ cx, cy, size, miss: 0 });
        }
        for (const roi of rois) {
          if (next.some((n) => Math.hypot(n.cx - roi.cx, n.cy - roi.cy) < Math.max(n.size, roi.size) * 0.8)) continue;
          if (roi.miss + 1 < ROI_KEEP) next.push({ ...roi, miss: roi.miss + 1, size: roi.size * 1.03 });
        }
        rois = next;
      }
      frames.push({ t, dets });
      k++;
      if (onProgress && (k % 5 === 0)) {
        const p = Math.min(1, t / Math.max(0.01, v.duration));
        const el = (performance.now() - started) / 1000;
        onProgress(p, p > 0.02 ? el / p - el : null);
      }
      // UI を止めないように時々譲る
      if (k % 8 === 0) await new Promise((r2) => setTimeout(r2, 0));
    }
  } finally {
    try { main.close(); } catch { /* 無視 */ }
    try { tiler && tiler.close(); } catch { /* 無視 */ }
  }
  if (signal && signal.aborted) throw new DOMException('中止しました', 'AbortError');
  return { frames, width: W, height: H };
}
