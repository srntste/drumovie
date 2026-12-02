// スタンプ（6キャラ＋塗りつぶし四角）とキーフレーム。
// 座標：x は映像の幅に対する比、y は高さに対する比（中心）。s は映像の幅に対する大きさ。r はラジアン。
import { drawCharacterAt, STAMP_BASE_WIDTH } from './characters.js';

export const STAMP = {
  DEFAULT_SIZE: 0.32,     // 新しいスタンプの大きさ（映像の幅比）
  MIN_SIZE: 0.04,
  MAX_SIZE: 2.0,
  KEY_EPS_FRAMES: 0.5,    // 同じ時刻とみなすキーフレームの幅（フレーム数）
  CHAR_HIT_W: 0.6,        // タッチ判定（大きさ比）
  CHAR_HIT_H: 0.72,
  HANDLE_R: 22,           // 拡大・回転ハンドルの半径（画面px）
};

let nextId = 1;

export function createStamp(kind, char, t, duration, opts = {}) {
  const st = {
    id: nextId++,
    kind,                       // 'char' | 'rect'
    char: char || 'porta',
    color: '#141414',
    aspect: 1.25,               // 四角の 高さ/幅
    start: t,
    end: duration,
    keys: [{ t, x: opts.x ?? 0.5, y: opts.y ?? 0.3, s: opts.s ?? STAMP.DEFAULT_SIZE, r: 0 }],
  };
  return st;
}

export function cloneStamp(st) {
  return { ...structuredClone(st), id: nextId++ };
}

function lerpAngle(a, b, u) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * u;
}

/** 時刻 t の位置・大きさ・回転（キーフレーム間は直線補間、範囲外は端の値） */
export function valueAt(st, t) {
  const k = st.keys;
  if (t <= k[0].t) return { ...k[0] };
  if (t >= k[k.length - 1].t) return { ...k[k.length - 1] };
  let i = 0;
  while (i + 1 < k.length && k[i + 1].t <= t) i++;
  const a = k[i], b = k[i + 1];
  const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, s: a.s + (b.s - a.s) * u, r: lerpAngle(a.r, b.r, u) };
}

export function keyAt(st, t, fps) {
  const eps = STAMP.KEY_EPS_FRAMES / (fps || 30);
  return st.keys.find((k) => Math.abs(k.t - t) <= eps) || null;
}

/** 時刻 t にキーフレームがなければ、今の値で追加して返す（自動キーフレーム） */
export function ensureKey(st, t, fps) {
  let k = keyAt(st, t, fps);
  if (k) return k;
  k = { ...valueAt(st, t), t };
  st.keys.push(k);
  st.keys.sort((a, b) => a.t - b.t);
  return k;
}

export function deleteKey(st, key) {
  if (st.keys.length <= 1) return false;
  st.keys = st.keys.filter((k) => k !== key);
  return true;
}

export function visibleAt(st, t) {
  return t >= st.start && t <= st.end;
}

/** スタンプを px 単位の形に（fr: 映像の表示矩形） */
export function geometry(st, t, fr) {
  const v = valueAt(st, t);
  const w = v.s * fr.w;
  const h = st.kind === 'rect' ? w * st.aspect : w * (STAMP.CHAR_HIT_H / STAMP.CHAR_HIT_W);
  return { cx: fr.x + v.x * fr.w, cy: fr.y + v.y * fr.h, w, h, r: v.r, v };
}

export function drawStamp(ctx, st, t, fr, rare) {
  const g = geometry(st, t, fr);
  if (st.kind === 'rect') {
    ctx.save();
    ctx.translate(g.cx, g.cy);
    ctx.rotate(g.r);
    ctx.fillStyle = st.color;
    ctx.fillRect(-g.w / 2, -g.h / 2, g.w, g.h);
    ctx.restore();
  } else {
    drawCharacterAt(ctx, st.char, g.cx, g.cy, g.w / STAMP_BASE_WIDTH, g.r, rare);
  }
}

// 点をスタンプのローカル座標へ
function toLocal(g, px, py) {
  const dx = px - g.cx, dy = py - g.cy;
  const c = Math.cos(-g.r), s = Math.sin(-g.r);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/** 半分の大きさの外枠（キャラは見た目に合わせてやや縦長） */
function halfBox(st, g) {
  if (st.kind === 'rect') return { hw: g.w / 2, hh: g.h / 2 };
  return { hw: g.w * STAMP.CHAR_HIT_W, hh: g.w * STAMP.CHAR_HIT_H };
}

export function hitStamp(st, t, fr, px, py) {
  const g = geometry(st, t, fr);
  const l = toLocal(g, px, py);
  const b = halfBox(st, g);
  return Math.abs(l.x) <= b.hw + 6 && Math.abs(l.y) <= b.hh + 6;
}

/** 右下ハンドルの位置（px） */
export function handlePos(st, t, fr) {
  const g = geometry(st, t, fr);
  const b = halfBox(st, g);
  const c = Math.cos(g.r), s = Math.sin(g.r);
  return { x: g.cx + b.hw * c - b.hh * s, y: g.cy + b.hw * s + b.hh * c, g };
}

export function drawSelection(ctx, st, t, fr, dpr) {
  const g = geometry(st, t, fr);
  const b = halfBox(st, g);
  ctx.save();
  ctx.translate(g.cx, g.cy);
  ctx.rotate(g.r);
  ctx.strokeStyle = '#4da3ff';
  ctx.lineWidth = 2 * dpr;
  ctx.setLineDash([6 * dpr, 4 * dpr]);
  ctx.strokeRect(-b.hw, -b.hh, b.hw * 2, b.hh * 2);
  ctx.setLineDash([]);
  // 拡大・回転ハンドル
  ctx.fillStyle = '#4da3ff';
  ctx.beginPath();
  ctx.arc(b.hw, b.hh, 11 * dpr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.arc(b.hw, b.hh, 5 * dpr, -Math.PI * 0.9, Math.PI * 0.4);
  ctx.stroke();
  ctx.restore();
}

export const clampSize = (s) => Math.max(STAMP.MIN_SIZE, Math.min(STAMP.MAX_SIZE, s));
