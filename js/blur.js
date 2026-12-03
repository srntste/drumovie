// ぼかし（楕円）とキーフレーム。x,y は映像比の中心、s は映像幅に対する楕円の幅、a は高さ/幅。
//
// 復元できないぼかし：
//   1) 範囲を「横 CELLS マス」まで縮小（細部の情報がここで消える）
//   2) マスごとにノイズを足す（逆算もできなくする）
//   3) なめらかに拡大してぼかしに見せる
// 強さ1（最低）でも顔の幅が7マスしかないので、個人は判別できない。

export const BLUR = {
  CELLS: [7, 6, 5, 4, 3], // 強さ1〜5 → 楕円の横幅のマス数
  NOISE: 18,
  MARGIN: 1.15,
  ASPECT: 1.3,            // 新しいぼかしの高さ/幅（顔に合わせて縦長）
  MIN_ASPECT: 0.2,
  MAX_ASPECT: 5,
  SIZE: 0.3,
  MIN_SIZE: 0.03,
  MAX_SIZE: 1.5,
  HANDLE_R: 22,
};

let nextId = 1;

export function createRegion(t, duration) {
  return {
    id: nextId++, start: t, end: duration,
    seed: Math.floor(Math.random() * 1e9),
    keys: [{ t, x: 0.5, y: 0.3, s: BLUR.SIZE, a: BLUR.ASPECT }],
  };
}

export function valueAt(rg, t) {
  const k = rg.keys;
  if (t <= k[0].t) return k[0];
  if (t >= k[k.length - 1].t) return k[k.length - 1];
  let i = 0;
  while (k[i + 1].t <= t) i++;
  const a = k[i], b = k[i + 1], u = (t - a.t) / (b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, s: a.s + (b.s - a.s) * u, a: a.a + (b.a - a.a) * u };
}

/** 時刻 t（半フレーム以内）のキーを返す。なければ今の値で作る */
export function ensureKey(rg, t, fps) {
  let k = rg.keys.find((x) => Math.abs(x.t - t) <= 0.5 / fps);
  if (k) return k;
  k = { ...valueAt(rg, t), t };
  rg.keys.push(k);
  rg.keys.sort((a, b) => a.t - b.t);
  return k;
}

export const visibleAt = (rg, t) => t >= rg.start && t <= rg.end;
export const clampSize = (s) => Math.max(BLUR.MIN_SIZE, Math.min(BLUR.MAX_SIZE, s));
export const clampAspect = (a) => Math.max(BLUR.MIN_ASPECT, Math.min(BLUR.MAX_ASPECT, a));

export function geometry(rg, t, fr) {
  const v = valueAt(rg, t);
  const hw = (v.s * fr.w) / 2;
  return { cx: fr.x + v.x * fr.w, cy: fr.y + v.y * fr.h, hw, hh: hw * v.a };
}

const small = document.createElement('canvas');
const mid = document.createElement('canvas');
const sctx = small.getContext('2d', { willReadFrequently: true });
const mctx = mid.getContext('2d');

function rand(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ctx に描かれた映像の範囲 rg を、復元できないぼかしで塗りつぶす（strength 1〜5） */
export function drawBlur(ctx, rg, t, fr, strength) {
  const g = geometry(rg, t, fr);
  const cells = BLUR.CELLS[Math.min(5, Math.max(1, strength)) - 1];
  const R = Math.max(g.hw, g.hh) * BLUR.MARGIN;
  const x0 = Math.floor(g.cx - R), y0 = Math.floor(g.cy - R), size = Math.ceil(R * 2);
  if (size < 2) return;
  // 1) 縮小
  const n = Math.max(2, Math.round(cells * size / (g.hw * 2)));
  small.width = small.height = n;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(ctx.canvas, x0, y0, size, size, 0, 0, n, n);
  // 2) ノイズ（範囲ごとに固定の乱数なのでちらつかない）
  const img = sctx.getImageData(0, 0, n, n);
  const d = img.data, rnd = rand(rg.seed);
  for (let i = 0; i < d.length; i += 4) {
    const k = (rnd() - 0.5) * 2 * BLUR.NOISE;
    d[i] += k; d[i + 1] += k; d[i + 2] += k; d[i + 3] = 255; // Uint8ClampedArray なので自動で 0〜255
  }
  sctx.putImageData(img, 0, 0);
  // 3) 2段階で拡大してなめらかに
  const m = Math.min(size, n * 4);
  mid.width = mid.height = m;
  mctx.imageSmoothingQuality = 'high';
  mctx.drawImage(small, 0, 0, m, m);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(g.cx, g.cy, g.hw, g.hh, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mid, x0, y0, size, size);
  ctx.restore();
}

export function hitRegion(rg, t, fr, px, py) {
  const g = geometry(rg, t, fr);
  return ((px - g.cx) / (g.hw + 8)) ** 2 + ((py - g.cy) / (g.hh + 8)) ** 2 <= 1;
}

/** つまみの位置：右下＝全体の大きさ、右＝横幅、下＝高さ */
export function handles(rg, t, fr) {
  const g = geometry(rg, t, fr);
  return { g, size: { x: g.cx + g.hw, y: g.cy + g.hh }, w: { x: g.cx + g.hw, y: g.cy }, h: { x: g.cx, y: g.cy + g.hh } };
}

export function drawSelection(ctx, rg, t, fr, dpr) {
  const g = geometry(rg, t, fr);
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = '#3b7bf6';
  ctx.lineWidth = 2 * dpr;
  ctx.setLineDash([6 * dpr, 4 * dpr]);
  ctx.beginPath();
  ctx.ellipse(g.cx, g.cy, g.hw, g.hh, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(g.cx + g.hw, g.cy + g.hh, 11 * dpr, 0, Math.PI * 2);
  ctx.fill();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fff';
  for (const [x, y] of [[g.cx + g.hw, g.cy], [g.cx, g.cy + g.hh]]) {
    ctx.beginPath();
    ctx.arc(x, y, 8 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
