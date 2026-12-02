// 動画の読み込みとフレーム取り出し（端末内のみ）
import { Input, BlobSource, ALL_FORMATS, VideoSampleSink } from '../vendor/mediabunny.mjs';

/**
 * 動画を開く。WebCodecs で復号できればそれを使い、だめなら <video> のシークで代用する。
 */
export async function openVideo(file, videoEl) {
  const url = URL.createObjectURL(file);
  videoEl.src = url;
  videoEl.muted = true;
  videoEl.playsInline = true;
  await new Promise((res, rej) => {
    const ok = () => { cleanup(); res(); };
    const ng = () => { cleanup(); rej(new Error('この動画は読み込めませんでした')); };
    const cleanup = () => { videoEl.removeEventListener('loadeddata', ok); videoEl.removeEventListener('error', ng); };
    videoEl.addEventListener('loadeddata', ok);
    videoEl.addEventListener('error', ng);
    videoEl.load();
  });

  const v = {
    file, url, el: videoEl,
    width: videoEl.videoWidth, height: videoEl.videoHeight, // 回転適用後の表示サイズ
    duration: videoEl.duration,
    input: null, track: null, canDecode: false, fps: 30, hasAudio: true, audioCodec: null,
  };
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (track) {
      v.input = input; v.track = track;
      v.canDecode = (typeof VideoDecoder !== 'undefined') && await track.canDecode();
      v.width = await track.getDisplayWidth();
      v.height = await track.getDisplayHeight();
      try { v.duration = await input.computeDuration(); } catch { /* 表示の長さを使う */ }
      try {
        const st = await track.computePacketStats(100);
        if (st.averagePacketRate > 1) v.fps = st.averagePacketRate;
      } catch { /* 30fps とみなす */ }
      const at = await input.getPrimaryAudioTrack();
      v.hasAudio = !!at;
      v.audioCodec = at ? at.codec : null;
    }
  } catch (e) {
    console.warn('mediabunny で開けませんでした。<video> で代用します', e);
  }
  if (!isFinite(v.duration) || v.duration <= 0) v.duration = videoEl.duration;
  return v;
}

export function closeVideo(v) {
  if (!v) return;
  try { URL.revokeObjectURL(v.url); } catch { /* 無視 */ }
  try { v.input && v.input.dispose && v.input.dispose(); } catch { /* 無視 */ }
}

function seekEl(el, t) {
  return new Promise((res) => {
    const done = () => { el.removeEventListener('seeked', done); res(); };
    el.addEventListener('seeked', done);
    el.currentTime = Math.min(Math.max(0, t), Math.max(0, el.duration - 0.001));
  });
}

/**
 * フレームを順に取り出して canvas に描く。
 * @param maxFps 解析する最大フレームレート（これより細かいフレームは飛ばす）
 * @yields 時刻(秒)。呼び出し側は yield 後に canvas を読む。
 */
export async function* iterateFrames(v, canvas, { maxFps = 30, signal } = {}) {
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  const minStep = 1 / maxFps - 1e-4;
  if (v.canDecode) {
    const sink = new VideoSampleSink(v.track);
    let last = -Infinity;
    for await (const s of sink.samples()) {
      if (signal && signal.aborted) { s.close(); break; }
      const t = s.timestamp;
      if (t - last < minStep) { s.close(); continue; }
      last = t;
      s.drawWithFit(ctx, { fit: 'fill' });
      s.close();
      yield t;
    }
    return;
  }
  // 代用：<video> のシーク（遅い）
  const step = 1 / Math.min(maxFps, 15);
  for (let t = 0; t < v.duration; t += step) {
    if (signal && signal.aborted) break;
    await seekEl(v.el, t);
    ctx.drawImage(v.el, 0, 0, canvas.width, canvas.height);
    yield t;
  }
}

/** 指定した時刻のフレームを小さな canvas に描いて ImageData を返す */
export async function* grabFrames(v, times, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (v.canDecode) {
    const sink = new VideoSampleSink(v.track);
    for await (const s of sink.samplesAtTimestamps(times)) {
      if (!s) { yield null; continue; }
      s.drawWithFit(ctx, { fit: 'fill' });
      s.close();
      yield ctx.getImageData(0, 0, w, h);
    }
    return;
  }
  for (const t of times) {
    await seekEl(v.el, t);
    ctx.drawImage(v.el, 0, 0, w, h);
    yield ctx.getImageData(0, 0, w, h);
  }
}

/** 揺れ具合から撮り方（固定／POV）を推測 */
export async function estimateShootingMode(v) {
  const N = 16;
  const W = 48, H = Math.max(16, Math.round(48 * v.height / v.width));
  const times = [];
  const dur = Math.max(0.5, v.duration);
  for (let i = 0; i < N; i++) {
    const t = dur * (0.05 + 0.9 * i / (N - 1));
    times.push(t, Math.min(dur - 0.01, t + 0.1));
  }
  const imgs = [];
  for await (const im of grabFrames(v, times, W, H)) imgs.push(im);
  const gray = (im) => {
    const g = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) g[i] = im.data[i * 4] * 0.3 + im.data[i * 4 + 1] * 0.59 + im.data[i * 4 + 2] * 0.11;
    return g;
  };
  // 平均の明るさ（背景の暗さ調整の自動量に使う）
  let lumaSum = 0, lumaN = 0;
  for (const im of imgs) { if (!im) continue; const g = gray(im); for (let i = 0; i < g.length; i++) lumaSum += g[i] / 255; lumaN += g.length; }
  const luma = lumaN ? lumaSum / lumaN : null;
  let shiftSum = 0, diffSum = 0, n = 0;
  for (let k = 0; k + 1 < imgs.length; k += 2) {
    if (!imgs[k] || !imgs[k + 1]) continue;
    const a = gray(imgs[k]), b = gray(imgs[k + 1]);
    let best = Infinity, bx = 0, by = 0, zero = 0;
    const R = 3;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let s = 0, c = 0;
      for (let y = R; y < H - R; y++) for (let x = R; x < W - R; x++) {
        s += Math.abs(a[y * W + x] - b[(y + dy) * W + (x + dx)]); c++;
      }
      s /= c;
      if (dx === 0 && dy === 0) zero = s;
      if (s < best - 0.5) { best = s; bx = dx; by = dy; }
    }
    shiftSum += Math.hypot(bx, by);
    diffSum += zero;
    n++;
  }
  if (!n) return { mode: 'fixed', shake: 0, luma };
  const shift = shiftSum / n, diff = diffSum / n;
  // 固定：背景が止まっていて差分が小さい。POV：全体がずれる／差分が大きい
  const shake = shift * 1.0 + diff / 12;
  return { mode: shake > 1.2 ? 'pov' : 'fixed', shake, shift, diff, luma };
}
