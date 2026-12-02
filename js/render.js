// 1フレームの合成：元映像 → 背景の暗さ調整 → スタンプ → 隅の文字
import { drawStamp, visibleAt, drawSelection } from './stamps.js';

/** 映像を枠に収める（contain）矩形 */
export function containRect(srcW, srcH, dstW, dstH) {
  const s = Math.min(dstW / srcW, dstH / srcH);
  const w = srcW * s, h = srcH * s;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

/**
 * ctx の fr にすでに映像が描かれている前提で、その上に重ねる。
 * @param scene { stamps, daily:{char,rare}, logo, darkener, dark }
 * @param extra { noDark, selectedId, dpr, polygon, polygonDraft }
 */
export function drawOverlay(ctx, fr, t, scene, extra = {}) {
  if (scene.darkener && scene.dark && !extra.noDark) {
    scene.darkener.apply(ctx, fr, t, scene.dark);
  }
  for (const st of scene.stamps) {
    if (!visibleAt(st, t)) continue;
    const rare = scene.daily.rare && st.kind === 'char' && st.char === scene.daily.char;
    drawStamp(ctx, st, t, fr, rare);
  }
  if (scene.logo && scene.logo.enabled && scene.logo.text) drawLogo(ctx, fr, scene.logo);
  // 以下はプレビューのみ
  const dpr = extra.dpr || 1;
  if (extra.polygon) drawPolygon(ctx, fr, extra.polygon, dpr, false);
  if (extra.polygonDraft) drawPolygon(ctx, fr, extra.polygonDraft, dpr, true);
  if (extra.selectedId != null) {
    const st = scene.stamps.find((s) => s.id === extra.selectedId);
    if (st && visibleAt(st, t)) drawSelection(ctx, st, t, fr, dpr);
  }
}

function drawPolygon(ctx, fr, pts, dpr, draft) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = draft ? '#ffd84d' : 'rgba(255,216,77,0.8)';
  ctx.lineWidth = 2 * dpr;
  ctx.setLineDash(draft ? [] : [8 * dpr, 6 * dpr]);
  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = fr.x + p.x * fr.w, y = fr.y + p.y * fr.h;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  if (!draft) ctx.closePath();
  ctx.stroke();
  ctx.restore();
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
  // TikTok の UI と重なりにくい位置
  const y = pos.startsWith('t') ? fr.y + fr.h * 0.09 : fr.y + fr.h * 0.80;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillText(logo.text, x + size * 0.06, y + size * 0.06);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(logo.text, x, y);
  ctx.restore();
}
