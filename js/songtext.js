// 曲名・アーティスト名の表示。見た目（位置・大きさ・色・フォント）はテンプレとして保存できる。
export const SONG = {
  DEFAULT_STYLE: { x: 0.5, y: 0.12, size: 0.055, color: 'white', font: 'system' }, // x,y は中心（映像比）、size は文字の高さ（映像の高さ比）
  ARTIST_RATIO: 0.72,   // アーティスト名の大きさ（曲名比）
  LINE_GAP: 0.25,       // 行間（曲名の大きさ比）
  MAX_WIDTH: 0.9,       // 横幅の上限（映像比）。超えたら縮める
};

const SYSTEM = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", sans-serif';

// 選べるフォント（fonts/ に同梱。選んだときに初めて読み込む）
export const FONTS = [
  { id: 'system', name: '標準' },
  { id: 'dela', name: '極太', file: 'DelaGothicOne.woff2' },
  { id: 'rock', name: 'ロック', file: 'RocknRollOne.woff2' },
  { id: 'reggae', name: 'レゲエ', file: 'ReggaeOne.woff2' },
  { id: 'pop', name: 'ポップ', file: 'MochiyPopOne.woff2' },
  { id: 'dot', name: 'ドット', file: 'DotGothic16.woff2' },
  { id: 'rampart', name: '立体', file: 'RampartOne.woff2' },
];
const loading = {};

/** フォントを読み込む（2回目以降はすぐ終わる） */
export function loadFont(id) {
  const f = FONTS.find((x) => x.id === id);
  if (!f || !f.file) return Promise.resolve();
  return (loading[id] ||= new FontFace(`dm-${id}`, `url(fonts/${f.file})`).load()
    .then((face) => { document.fonts.add(face); })
    .catch((e) => { delete loading[id]; throw e; }));
}

/** canvas 用の font 指定。標準は太字、同梱フォントは1種類の太さだけなのでそのまま */
function font(style, px, artist) {
  if (!style.font || style.font === 'system') return `${artist ? 500 : 700} ${px}px ${SYSTEM}`;
  return `${px}px "dm-${style.font}", ${SYSTEM}`;
}

/** 文字の配置を計算（px） */
function layout(ctx, fr, song, style) {
  const title = (song.title || '').trim(), artist = (song.artist || '').trim();
  if (!title && !artist) return null;
  let ts = style.size * fr.h;
  const as = () => ts * SONG.ARTIST_RATIO;
  const measure = () => {
    ctx.font = font(style, ts);
    const tw = title ? ctx.measureText(title).width : 0;
    ctx.font = font(style, as(), true);
    const aw = artist ? ctx.measureText(artist).width : 0;
    return Math.max(tw, aw);
  };
  let w = measure();
  const maxW = fr.w * SONG.MAX_WIDTH;
  if (w > maxW) { ts *= maxW / w; w = measure(); }
  const gap = title && artist ? ts * SONG.LINE_GAP : 0;
  const h = (title ? ts : 0) + gap + (artist ? as() : 0);
  const cx = fr.x + style.x * fr.w, cy = fr.y + style.y * fr.h;
  return { title, artist, ts, as: as(), gap, w, h, cx, top: cy - h / 2 };
}

export function drawSong(ctx, fr, song, style) {
  const L = layout(ctx, fr, song, style);
  if (!L) return;
  const white = style.color !== 'black';
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  // 読みやすさのための薄い影
  ctx.shadowColor = white ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.5)';
  ctx.shadowBlur = L.ts * 0.25;
  ctx.fillStyle = white ? '#ffffff' : '#111111';
  let y = L.top;
  if (L.title) {
    ctx.font = font(style, L.ts);
    ctx.fillText(L.title, L.cx, y);
    y += L.ts + L.gap;
  }
  if (L.artist) {
    ctx.font = font(style, L.as, true);
    ctx.globalAlpha = 0.9;
    ctx.fillText(L.artist, L.cx, y);
  }
  ctx.restore();
}

/** 文字の範囲（px）。タッチ判定と選択枠用 */
export function songBox(ctx, fr, song, style) {
  const L = layout(ctx, fr, song, style);
  if (!L) return null;
  const pad = L.ts * 0.4;
  return { x: L.cx - L.w / 2 - pad, y: L.top - pad, w: L.w + pad * 2, h: L.h + pad * 2 };
}

export function drawSongSelection(ctx, box, dpr) {
  ctx.save();
  ctx.strokeStyle = '#3b7bf6';
  ctx.lineWidth = 2 * dpr;
  ctx.setLineDash([6 * dpr, 4 * dpr]);
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.restore();
}
