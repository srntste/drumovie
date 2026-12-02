// 1フレームの合成：元映像 → 顔の範囲を不透明に塗りつぶし → キャラ → 任意の四角 → ロゴ
import { drawCharacter, bodyColor, CHAR_ORDER } from './characters.js';
import { coversAt, TRACK } from './track.js';

/** 映像を枠に収める（contain）矩形 */
export function containRect(srcW, srcH, dstW, dstH) {
  const s = Math.min(dstW / srcW, dstH / srcH);
  const w = srcW * s, h = srcH * s;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

export function charForCover(cover, daily, t) {
  if (daily.char !== 'all') return daily.char;
  const k = (cover.ordinal || 0) + Math.floor(t / TRACK.ALL_SWITCH_SEC);
  return CHAR_ORDER[k % CHAR_ORDER.length];
}

/**
 * 映像以外の重ね描き。ctx にはすでに映像が fr（映像の表示矩形, px）に描かれている前提。
 * @param ctx 2D
 * @param fr {x,y,w,h} 映像の表示矩形
 * @param t 元動画の時刻（秒）
 * @param scene { model, edits, opts:{hideSelf, hideReflections}, daily:{char,rare}, logo, react(t) }
 */
export function drawOverlay(ctx, fr, t, scene, extra = {}) {
  const { covers, rects } = coversAt(scene.model, t, scene.edits, scene.opts);
  const react = scene.react ? scene.react(t) : {};
  // 1) 塗りつぶし（元の画素を完全に消す）
  for (const c of covers) {
    const id = charForCover(c, scene.daily, t);
    ctx.fillStyle = bodyColor(id, scene.daily.rare);
    ctx.beginPath();
    ctx.ellipse(fr.x + c.cx * fr.w, fr.y + c.cy * fr.h, Math.max(1, c.hw * fr.w), Math.max(1, c.hh * fr.h), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const r of rects) {
    ctx.fillStyle = r.color || '#111';
    ctx.fillRect(fr.x + r.x * fr.w, fr.y + r.y * fr.h, r.w * fr.w, r.h * fr.h);
  }
  // 2) キャラ（塗りつぶし範囲より必ず大きい）
  for (const c of covers) {
    const id = charForCover(c, scene.daily, t);
    drawCharacter(ctx, id, {
      cx: fr.x + c.cx * fr.w, cy: fr.y + c.cy * fr.h,
      hw: c.hw * fr.w, hh: c.hh * fr.h,
      roll: c.roll, yaw: c.yaw, pitch: c.pitch,
      blink: c.blink > 0.45 ? 1 : 0,
      mouth: Math.max(0, (c.jaw - 0.08) * 2.2),
      rare: scene.daily.rare, react, t,
    });
  }
  // 3) ロゴ
  if (scene.logo && scene.logo.enabled && scene.logo.text) drawLogo(ctx, fr, scene.logo);
  // 4) 編集用の枠（プレビューのみ）
  if (extra.selected) drawSelection(ctx, fr, extra.selected, covers, rects);
  return { covers, rects };
}

function drawLogo(ctx, fr, logo) {
  const size = Math.round(fr.h * 0.022);
  ctx.save();
  ctx.font = `600 ${size}px -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif`;
  ctx.textBaseline = 'alphabetic';
  const pad = fr.h * 0.03;
  const m = ctx.measureText(logo.text);
  const pos = logo.position || 'br';
  const x = pos.endsWith('l') ? fr.x + pad : fr.x + fr.w - pad - m.width;
  // TikTok の UI と重なりにくいように上側は少し下、下側は少し上
  const y = pos.startsWith('t') ? fr.y + fr.h * 0.09 : fr.y + fr.h * 0.80;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillText(logo.text, x + size * 0.06, y + size * 0.06);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(logo.text, x, y);
  ctx.restore();
}

function drawSelection(ctx, fr, sel, covers, rects) {
  ctx.save();
  ctx.strokeStyle = '#4da3ff';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  let box = null;
  if (sel.kind === 'track') {
    const c = covers.find((x) => x.trackId === sel.id);
    if (c) box = { x: c.cx - c.hw, y: c.cy - c.hh, w: c.hw * 2, h: c.hh * 2 };
  } else if (sel.kind === 'edit') {
    const c = covers.find((x) => x.editId === sel.id);
    const r = rects.find((x) => x.id === sel.id);
    if (c) box = { x: c.cx - c.hw, y: c.cy - c.hh, w: c.hw * 2, h: c.hh * 2 };
    if (r) box = { x: r.x, y: r.y, w: r.w, h: r.h };
  }
  if (box) {
    const x = fr.x + box.x * fr.w, y = fr.y + box.y * fr.h, w = box.w * fr.w, h = box.h * fr.h;
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    ctx.fillStyle = '#4da3ff';
    const hs = 14;
    ctx.fillRect(x + w - hs / 2, y + h - hs / 2, hs, hs); // 右下：大きさ変更ハンドル
  }
  ctx.restore();
}
