// キャラクター6体。形・色・座標は仕様書のSVGそのまま（SVG座標系で描画する）。
// 各キャラは「顔の範囲」の赤い楕円（rx30 ry40）の中心 center を基準に顔へ合わせる。
// safe: 頭の本体の内側に収まる楕円の半径（SVG単位, center基準）。顔の塗りつぶし範囲がこの中に収まるよう拡大する。

export const CHAR_ORDER = ['porta', 'zeb', 'dotton', 'bolt', 'belze', 'gocha'];

const P = (d) => new Path2D(d);

// 共通ヘルパー
function fillPath(ctx, d, fill, stroke, sw) {
  const p = typeof d === 'string' ? P(d) : d;
  if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 1; ctx.stroke(p); }
}
function ell(ctx, cx, cy, rx, ry, fill, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
}
function circ(ctx, cx, cy, r, fill) { ell(ctx, cx, cy, r, r, fill); }
function rect(ctx, x, y, w, h, fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
function rrect(ctx, x, y, w, h, r, fill, stroke, sw) {
  ctx.beginPath();
  r = Math.min(r, w / 2, h / 2);
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : roundRectPath(ctx, x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 1; ctx.stroke(); }
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function line(ctx, x1, y1, x2, y2, stroke, sw, cap) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.lineCap = cap || 'butt'; ctx.stroke(); ctx.lineCap = 'butt';
}
function strokePath(ctx, d, stroke, sw, cap) {
  ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.lineCap = cap || 'butt'; ctx.stroke(P(d)); ctx.lineCap = 'butt';
}
// 目を閉じた形（横線）
function closedEye(ctx, cx, cy, w, color, sw = 3) { line(ctx, cx - w, cy, cx + w, cy, color, sw, 'round'); }

// s: 状態 { c(color) , fx, fy (表情パーツのずれ), blink(0..1), mouth(0..1.5), t(秒), react{} }

const porta = {
  id: 'porta', name: 'ポルタ', motif: 'おばけ',
  center: [105, 104], safe: [43, 43], body: '#e3e5e0',
  draw(ctx, s) {
    const c = s.c;
    strokePath(ctx, 'M62 92 A45 45 0 0 1 148 92', c('#3a3a36'), 3.5);
    fillPath(ctx, 'M58 98 A47 50 0 0 1 152 98 L152 158 Q141 148 129 159 Q117 148 105 159 Q93 148 81 159 Q69 148 58 158 Z', c('#e3e5e0'), c('#8b8f88'), 1);
    rrect(ctx, 48, 88, 11, 24, 4, c('#3a3a36'));
    rrect(ctx, 151, 88, 11, 24, 4, c('#3a3a36'));
    const { fx, fy } = s;
    if (s.blink > 0.5) { closedEye(ctx, 89 + fx, 97 + fy, 9, c('#141414'), 3); closedEye(ctx, 121 + fx, 97 + fy, 9, c('#141414'), 3); }
    else { ell(ctx, 89 + fx, 96 + fy, 10, 12 * (1 - s.blink * 0.6), c('#141414')); ell(ctx, 121 + fx, 96 + fy, 10, 12 * (1 - s.blink * 0.6), c('#141414')); }
    // 口：縦長。開きで縦に伸びる（スネア反応も加算）
    const open = Math.min(1.6, s.mouth + (s.react.snare || 0) * 0.6);
    const ry = 12 * (1 + open * 0.7);
    ell(ctx, 105 + fx, 128 + fy + (ry - 12) * 0.5, 6 * (1 + open * 0.1), ry, c('#141414'));
  },
};

const zeb = {
  id: 'zeb', name: 'ゼブ', motif: '宇宙人',
  center: [275, 106], safe: [42, 44], body: '#a6bd86',
  draw(ctx, s) {
    const c = s.c;
    line(ctx, 262, 58, 252, 34, c('#56683f'), 2.5);
    strokePath(ctx, 'M290 58 Q302 46 310 54', c('#56683f'), 2.5);
    const glow = s.react.kick || 0;
    if (glow > 0.05) {
      ctx.save(); ctx.globalAlpha = Math.min(0.8, glow);
      circ(ctx, 251, 31, 5 + 5 * glow, c('#e8e6a0')); circ(ctx, 311, 56, 5 + 5 * glow, c('#e8e6a0'));
      ctx.restore();
    }
    circ(ctx, 251, 31, 5, glow > 0.05 ? c('#eceaa2') : c('#b8b66a'));
    circ(ctx, 311, 56, 5, glow > 0.05 ? c('#eceaa2') : c('#b8b66a'));
    fillPath(ctx, 'M226 92 Q228 50 275 50 Q322 50 324 92 Q328 132 302 152 Q275 166 248 152 Q222 132 226 92Z', c('#a6bd86'), c('#56683f'), 1);
    const { fx, fy } = s;
    const ey = 1 - s.blink * 0.85;
    ell(ctx, 257 + fx, 98 + fy, 16, 10 * ey, c('#121510'), 25 * Math.PI / 180);
    ell(ctx, 293 + fx, 98 + fy, 16, 10 * ey, c('#121510'), -25 * Math.PI / 180);
    if (s.mouth < 0.15) line(ctx, 266 + fx, 135 + fy, 284 + fx, 135 + fy, c('#33402a'), 2, 'round');
    else ell(ctx, 275 + fx, 135 + fy, 9, 1 + s.mouth * 8, c('#33402a'));
  },
};

const dotton = {
  id: 'dotton', name: 'ドットン', motif: 'ドット絵',
  center: [105, 284], safe: [40, 44], body: '#7a63a0',
  draw(ctx, s) {
    const c = s.c;
    const g = s.react.glitch || 0; // 叩いた瞬間にズレが大きくなる
    const shift = 6 + g * 10;
    rect(ctx, 58, 225, 12, 12, c('#7a63a0')); rect(ctx, 140, 225, 12, 12, c('#7a63a0'));
    rect(ctx, 58, 237, 94, 33, c('#7a63a0'));
    rect(ctx, 58 + shift, 270, 94, 12, c('#7a63a0'));
    rect(ctx, 58, 282, 94, 55, c('#7a63a0'));
    const { fx, fy } = s;
    const eh = s.blink > 0.5 ? 4 : 18;
    const eo = (18 - eh) / 2;
    rect(ctx, 74 + fx, 250 + fy + eo, 18, eh, c('#140e1c')); rect(ctx, 118 + fx, 250 + fy + eo, 18, eh, c('#140e1c'));
    const mh = 11 * (1 + s.mouth * 1.2);
    rect(ctx, 78 + fx, 302 + fy, 54, mh, c('#140e1c'));
    rect(ctx, 164 + g * 4, 244, 6, 6, c('#5c4a7a')); rect(ctx, 42 - g * 4, 300, 6, 6, c('#5c4a7a'));
  },
};

const bolt = {
  id: 'bolt', name: 'ボルト', motif: 'ロボット',
  center: [275, 284], safe: [44, 50], body: '#a9aba5',
  draw(ctx, s) {
    const c = s.c;
    // メトロノーム（針はテンポで揺れる。テンポ不明時は静止）
    fillPath(ctx, 'M265 230 L285 230 L280 214 L270 214Z', c('#7d6650'));
    const ang = s.react.metronome || 0; // ラジアン
    const base = Math.atan2(202 - 228, 267 - 275);
    const len = Math.hypot(267 - 275, 202 - 228);
    const a = base + ang;
    line(ctx, 275, 228, 275 + Math.cos(a) * len, 228 + Math.sin(a) * len, c('#2b2925'), 2);
    rrect(ctx, 228, 230, 94, 108, 10, c('#a9aba5'), c('#5c5f59'), 1);
    const { fx, fy } = s;
    rrect(ctx, 240 + fx, 256 + fy, 70, 20, 10, c('#181a17'));
    const on = s.react.eyeOn === undefined ? true : s.react.eyeOn;
    const eh = s.blink > 0.5 ? 2 : 8;
    rrect(ctx, 249 + fx, 262 + fy + (8 - eh) / 2, 20, eh, Math.min(3, eh / 2), on ? c('#d6453a') : c('#5a2a26'));
    rrect(ctx, 282 + fx, 264 + fy, 20, 4, 2, c('#3a3d38'));
    const mh = 15 + s.mouth * 6;
    rrect(ctx, 254 + fx, 304 + fy, 42, mh, 3, c('#5c5f59'));
    for (const x of [262, 271, 280, 289]) line(ctx, x + fx, 306 + fy, x + fx, 304 + fy + mh - 2, c('#a9aba5'), 1.5);
    circ(ctx, 238, 310, 4.5, c('#8a8c86')); circ(ctx, 312, 310, 4.5, c('#8a8c86'));
  },
};

const belze = {
  id: 'belze', name: 'ベルゼ', motif: '小悪魔',
  center: [105, 464], safe: [44, 50], body: '#5e3f68',
  draw(ctx, s) {
    const c = s.c;
    fillPath(ctx, 'M72 422 Q58 396 72 386 Q78 404 88 414Z', c('#c4beb2'));
    fillPath(ctx, 'M138 422 Q152 396 138 386 Q132 404 122 414Z', c('#c4beb2'));
    ctx.beginPath(); ctx.ellipse(105, 464, 48, 56, 0, 0, Math.PI * 2);
    ctx.fillStyle = c('#5e3f68'); ctx.fill(); ctx.strokeStyle = c('#3a2442'); ctx.lineWidth = 1; ctx.stroke();
    const { fx, fy } = s;
    if (s.blink > 0.5) { closedEye(ctx, 89 + fx, 452 + fy, 8, c('#e4dfd3'), 2.5); closedEye(ctx, 121 + fx, 452 + fy, 8, c('#e4dfd3'), 2.5); }
    else {
      circ(ctx, 89 + fx, 452 + fy, 9, c('#e4dfd3')); circ(ctx, 121 + fx, 452 + fy, 9, c('#e4dfd3'));
      circ(ctx, 89 + fx, 452 + fy, 2, c('#1a0f1e')); circ(ctx, 121 + fx, 452 + fy, 2, c('#1a0f1e'));
    }
    // 口：音が大きいほど広がる＋口の開き
    const wide = Math.min(1, (s.react.loud || 0)) * 8;
    const depth = 20 + s.mouth * 14;
    const x1 = 80 - wide, x2 = 130 + wide;
    strokePath(ctx, `M${x1 + fx} ${480 + fy} Q${105 + fx} ${480 + depth + fy} ${x2 + fx} ${480 + fy}`, c('#1a0f1e'), 3, 'round');
    const ty = 489 + fy + (depth - 20) * 0.45;
    fillPath(ctx, `M${96 + fx} ${ty} L${100 + fx} ${ty} L${98 + fx} ${ty + 6}Z`, c('#e4dfd3'));
    fillPath(ctx, `M${110 + fx} ${ty} L${114 + fx} ${ty} L${112 + fx} ${ty + 6}Z`, c('#e4dfd3'));
  },
};

const gocha = {
  id: 'gocha', name: 'ゴチャ', motif: '全部混ぜ',
  center: [275, 472], safe: [43, 40], body: '#e3e5e0',
  draw(ctx, s) {
    const c = s.c;
    const swap = s.react.swap || 0; // 叩くたびにパーツ入れ替え（0..3）
    line(ctx, 258, 414, 250, 392, c('#56683f'), 2.5);
    circ(ctx, 249, 389, 5, c('#b8b66a'));
    fillPath(ctx, 'M300 424 Q312 398 298 390 Q296 406 288 416Z', c('#c4beb2'));
    strokePath(ctx, 'M232 460 A43 43 0 0 1 318 460', c('#3a3a36'), 3.5);
    fillPath(ctx, 'M228 466 A47 52 0 0 1 322 466 L322 520 Q311 510 299 521 Q287 510 275 521 Q263 510 251 521 Q239 510 228 520 Z', c('#e3e5e0'), c('#8b8f88'), 1);
    rrect(ctx, 318, 454, 11, 24, 4, c('#3a3a36'));
    const { fx, fy } = s;
    // 目：ロボの赤い目とドットの目。swap が奇数なら左右入れ替え
    const robotX = (swap % 2) ? 270 : 242, dotX = (swap % 2) ? 244 : 286;
    rrect(ctx, robotX + fx, 446 + fy, 34, 18, 9, c('#181a17'));
    const rh = s.blink > 0.5 ? 2 : 8;
    rrect(ctx, robotX + 8 + fx, 451 + fy + (8 - rh) / 2, 18, rh, Math.min(3, rh / 2), c('#d6453a'));
    const dh = s.blink > 0.5 ? 4 : 18;
    rect(ctx, dotX + fx, 446 + fy + (18 - dh) / 2, 18, dh, c('#140e1c'));
    // ギザギザ口（口の開きで上下に広がる）。swap>=2 で段を反転
    const sp = s.mouth * 6;
    const flip = swap >= 2;
    const up = flip ? 494 : 484, dn = flip ? 484 : 494;
    rect(ctx, 256 + fx, up + fy - (flip ? -sp : sp) * 0.5, 10, 10, c('#140e1c'));
    rect(ctx, 266 + fx, dn + fy + (flip ? -sp : sp) * 0.5, 10, 10, c('#140e1c'));
    rect(ctx, 276 + fx, up + fy - (flip ? -sp : sp) * 0.5, 10, 10, c('#140e1c'));
    rect(ctx, 286 + fx, dn + fy + (flip ? -sp : sp) * 0.5, 10, 10, c('#140e1c'));
    circ(ctx, 238, 490, 4.5, c('#8a8c86'));
    ctx.beginPath(); ctx.moveTo(300, 478); ctx.lineTo(304, 488); ctx.strokeStyle = c('#8b8f88'); ctx.lineWidth = 1.5; ctx.stroke();
  },
};

export const CHARACTERS = { porta, zeb, dotton, bolt, belze, gocha };

// レア色違い（くすんだトーン）
export const RARE_PALETTES = {
  porta: { label: '黒いポルタ', map: { '#e3e5e0': '#34353a', '#8b8f88': '#1d1e22', '#3a3a36': '#8a8a82', '#141414': '#d8d9d2' }, body: '#34353a' },
  zeb: { label: '赤いゼブ', map: { '#a6bd86': '#b4766a', '#56683f': '#6b3a30', '#b8b66a': '#d4a466', '#eceaa2': '#f2cf90', '#e8e6a0': '#f2cf90', '#33402a': '#3e221c' }, body: '#b4766a' },
  dotton: { label: '緑のドットン', map: { '#7a63a0': '#5f8a62', '#5c4a7a': '#40664a', '#140e1c': '#0e1a10' }, body: '#5f8a62' },
  bolt: { label: '青銅のボルト', map: { '#a9aba5': '#a08259', '#5c5f59': '#5d4631', '#8a8c86': '#85663f', '#3a3d38': '#3d2f22', '#7d6650': '#4f5a5c' }, body: '#a08259' },
  belze: { label: '赤いベルゼ', map: { '#5e3f68': '#8a3d3d', '#3a2442': '#4d1d1d', '#c4beb2': '#d9cdb0' }, body: '#8a3d3d' },
  gocha: { label: '黒いゴチャ', map: { '#e3e5e0': '#34353a', '#8b8f88': '#1d1e22', '#3a3a36': '#8a8a82', '#140e1c': '#d8d9d2', '#c4beb2': '#7a6f8f' }, body: '#34353a' },
};

export function bodyColor(id, rare) {
  return rare && RARE_PALETTES[id] ? RARE_PALETTES[id].body : CHARACTERS[id].body;
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * キャラを描く。
 * @param ctx 2Dコンテキスト（画面ピクセル）
 * @param id キャラID
 * @param o { cx, cy: 塗りつぶし楕円の中心(px), hw, hh: 塗りつぶし楕円の半径(px), roll(rad), yaw, pitch(-1..1), blink, mouth, rare, react, t }
 * 塗りつぶし楕円を回転込みで内側に完全に収める倍率で描く（＝キャラは常に塗りつぶし範囲より大きい）。
 */
export function drawCharacter(ctx, id, o) {
  const ch = CHARACTERS[id];
  if (!ch) return;
  const roll = o.roll || 0;
  const cos = Math.abs(Math.cos(roll)), sin = Math.abs(Math.sin(roll));
  // キャラ座標系に回した塗りつぶし楕円の外接矩形の半幅
  const X = Math.sqrt(o.hw * o.hw * cos * cos + o.hh * o.hh * sin * sin);
  const Y = Math.sqrt(o.hw * o.hw * sin * sin + o.hh * o.hh * cos * cos);
  const [rx, ry] = ch.safe;
  const MARGIN = 1.08;
  const scale = Math.sqrt((X / rx) ** 2 + (Y / ry) ** 2) * MARGIN;
  const map = o.rare && RARE_PALETTES[id] ? RARE_PALETTES[id].map : null;
  const c = map ? (col) => map[col] || col : (col) => col;
  const s = {
    c,
    fx: clamp((o.yaw || 0) * 7, -7, 7),
    fy: clamp((o.pitch || 0) * 6, -6, 6),
    blink: clamp(o.blink || 0, 0, 1),
    mouth: clamp(o.mouth || 0, 0, 1.5),
    t: o.t || 0,
    react: o.react || {},
  };
  ctx.save();
  ctx.translate(o.cx, o.cy);
  ctx.rotate(roll);
  ctx.scale(scale, scale);
  ctx.translate(-ch.center[0], -ch.center[1]);
  ch.draw(ctx, s);
  ctx.restore();
}

/** スタンプ用：顔の範囲（赤い楕円）の中心を (cx,cy) に、scale 倍・rot ラジアン回転で描く（動かない絵） */
export const STAMP_BASE_WIDTH = 94; // 頭の本体の幅（SVG単位）。スタンプの「大きさ」はこの幅
export function drawCharacterAt(ctx, id, cx, cy, scale, rot, rare) {
  const ch = CHARACTERS[id];
  if (!ch) return;
  const map = rare && RARE_PALETTES[id] ? RARE_PALETTES[id].map : null;
  const c = map ? (col) => map[col] || col : (col) => col;
  const s = { c, fx: 0, fy: 0, blink: 0, mouth: 0, t: 0, react: {} };
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot || 0);
  ctx.scale(scale, scale);
  ctx.translate(-ch.center[0], -ch.center[1]);
  ch.draw(ctx, s);
  ctx.restore();
}

/** アイコンやカード用：キャラを指定サイズの枠の中央に描く */
export function drawCharacterCard(ctx, id, x, y, size, opts = {}) {
  const ch = CHARACTERS[id];
  const r = size * 0.24;
  drawCharacter(ctx, id, { cx: x + size / 2, cy: y + size * 0.54, hw: r * 0.95, hh: r, ...opts });
  return ch;
}
