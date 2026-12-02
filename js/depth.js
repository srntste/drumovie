// 奥行き推定（Depth Anything V2 Small, 端末内）。POVモードの背景調整に使う。
// 重い処理なので、動画全体から間引いて（DEPTH.FPS 枚/秒）推定し、時間方向は補間でなめらかにする。
import { grabFrames } from './media.js';

export const DEPTH = {
  FPS: 1,                 // 1秒あたり何枚推定するか
  INPUT_LONG: 322,        // モデル入力の長辺（14の倍数）
  INPUT_SHORT: 182,       // モデル入力の短辺（14の倍数）
  MAX_MS_PER_FRAME: 2500, // これより遅い端末では使わない（周辺減光だけにする）
  TEMPORAL_SMOOTH: 0.5,   // 前後の推定との混ぜ具合（ブレ対策）
};

const ORT_URL = new URL('../vendor/ort/ort.wasm.min.mjs', import.meta.url).href;
const ORT_BASE = new URL('../vendor/ort/', import.meta.url).href;
const MODEL_URL = new URL('../models/depth_anything_v2_small_q8.onnx', import.meta.url).href;

let sessionP = null;
async function getSession() {
  if (!sessionP) {
    sessionP = (async () => {
      const ort = await import(ORT_URL);
      ort.env.wasm.wasmPaths = ORT_BASE;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      const session = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return { ort, session };
    })();
    sessionP.catch(() => { sessionP = null; });
  }
  return sessionP;
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

async function inferOne(ort, session, img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    input[i] = (data[i * 4] / 255 - MEAN[0]) / STD[0];
    input[n + i] = (data[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
    input[2 * n + i] = (data[i * 4 + 2] / 255 - MEAN[2]) / STD[2];
  }
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) };
  const out = await session.run(feeds);
  const t = out[session.outputNames[0]];
  const dims = t.dims; // [1, H, W]
  return { data: t.data, w: dims[dims.length - 1], h: dims[dims.length - 2] };
}

/** 推定結果（相対的な近さ：大きいほど手前）を mw×mh に縮小し、0..1 に正規化 */
function toGrid(d, mw, mh) {
  const out = new Float32Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    const sx = Math.min(d.w - 1, Math.floor((x + 0.5) * d.w / mw));
    const sy = Math.min(d.h - 1, Math.floor((y + 0.5) * d.h / mh));
    out[y * mw + x] = d.data[sy * d.w + sx];
  }
  const sorted = Array.from(out).sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.05)], hi = sorted[Math.floor(sorted.length * 0.95)];
  const span = Math.max(1e-6, hi - lo);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, (out[i] - lo) / span));
  return out;
}

/**
 * 動画全体の奥行きを推定する。
 * @returns { times: number[], maps: Float32Array[], mw, mh } または { unavailable: true, reason }
 */
export async function analyzeDepth(v, mw, mh, { onProgress, signal } = {}) {
  let ort, session;
  try {
    ({ ort, session } = await getSession());
  } catch (e) {
    console.warn('奥行き推定モデルを読み込めません', e);
    return { unavailable: true, reason: 'モデルを読み込めませんでした' };
  }
  const portrait = v.height >= v.width;
  const iw = portrait ? DEPTH.INPUT_SHORT : DEPTH.INPUT_LONG;
  const ih = portrait ? DEPTH.INPUT_LONG : DEPTH.INPUT_SHORT;
  const times = [];
  for (let t = 0; t < v.duration; t += 1 / DEPTH.FPS) times.push(t);
  if (times[times.length - 1] < v.duration - 0.3) times.push(Math.max(0, v.duration - 0.05));
  const maps = [];
  let k = 0;
  for await (const img of grabFrames(v, times, iw, ih)) {
    if (signal && signal.aborted) throw new DOMException('中止しました', 'AbortError');
    const t0 = performance.now();
    const d = img ? await inferOne(ort, session, img) : null;
    const ms = performance.now() - t0;
    if (k === 1 && ms > DEPTH.MAX_MS_PER_FRAME) {
      return { unavailable: true, reason: `この端末では重すぎます（1枚 ${Math.round(ms)}ms）` };
    }
    maps.push(d ? toGrid(d, mw, mh) : (maps[maps.length - 1] || new Float32Array(mw * mh).fill(1)));
    k++;
    onProgress && onProgress(k / times.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  // 時間方向になめらかに（前後と混ぜる）
  const a = DEPTH.TEMPORAL_SMOOTH;
  const sm = maps.map((m, i) => {
    const p = maps[Math.max(0, i - 1)], n = maps[Math.min(maps.length - 1, i + 1)];
    const o = new Float32Array(m.length);
    for (let j = 0; j < m.length; j++) o[j] = m[j] * (1 - a) + (p[j] + n[j]) * a / 2;
    return o;
  });
  return { times, maps: sm, mw, mh };
}

/** 時刻 t の奥行き（前後の推定を直線補間） */
export function depthAt(depth, t, out) {
  const { times, maps } = depth;
  let i = 0;
  while (i + 1 < times.length && times[i + 1] <= t) i++;
  const a = maps[i], b = maps[Math.min(maps.length - 1, i + 1)];
  const u = i + 1 < times.length ? Math.max(0, Math.min(1, (t - times[i]) / Math.max(1e-6, times[i + 1] - times[i]))) : 0;
  for (let j = 0; j < out.length; j++) out[j] = a[j] + (b[j] - a[j]) * u;
  return out;
}
