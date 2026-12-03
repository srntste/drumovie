import { loadSettings, saveSettings } from './storage.js';
import { openVideo } from './media.js';
import { drawOverlay } from './render.js';
import { BLUR, createRegion, ensureKey, visibleAt, hitRegion, handles, clampSize, clampAspect } from './blur.js';
import { songBox, FONTS, loadFont } from './songtext.js';
import { findFirstHit, LEAD } from './audio.js';
import { exportVideo, share } from './export.js';

const $ = (id) => document.getElementById(id);
const videoEl = $('srcVideo');
const stage = $('stage');
const sctx = stage.getContext('2d');

const settings = loadSettings();
const persist = () => saveSettings(settings);
let video = null;          // 開いている動画
let regions = [];          // ぼかし
let selectedId = null;
const song = { title: '', artist: '' };
let trim = {};             // { on, start, status }
let tab = 'blur';
let result = null, abort = null;

const fmt = (t) => {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
};
const dur = () => video.duration;
const now = () => videoEl.currentTime;
const trimStart = () => (trim.on ? trim.start : 0);
const scene = () => ({ regions, strength: settings.strength, song, style: settings.style });
const selected = () => regions.find((r) => r.id === selectedId) || null;
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  window.scrollTo(0, 0);
}

// ---------- 動画を選ぶ ----------
$('fileInput').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    video = await openVideo(file, videoEl);
  } catch (err) {
    alert(err.message);
    return;
  }
  regions = []; selectedId = null;
  trim = { on: true, start: 0, status: '音声から最初の一発を探しています…' };
  enterEdit();
  const tr = trim; // 解析中に別の動画を開いたり手動で決めたら、結果は使わない
  findFirstHit(video).then((hit) => {
    if (hit == null) throw new Error('最初の一発が見つかりませんでした。');
    tr.status = `最初の一発：${fmt(hit)}`;
    if (!tr.manual) tr.start = Math.max(0, hit - LEAD);
  }).catch((err) => {
    console.warn(err);
    tr.status = (err.message.startsWith('最初') ? err.message : '音声を解析できませんでした。') + '「今の位置から開始」で決められます。';
    if (!tr.manual) tr.on = false;
  }).finally(() => { if (tr === trim) { renderTrim(); renderTimeline(); } });
};
$('btnBackHome').onclick = () => {
  if (regions.length && !confirm('今の編集を破棄して、別の動画を選びますか？')) return;
  pause();
  show('secHome');
};

// ---------- プレビュー ----------
let dpr = 1, playing = false, seeking = false;
const frameRect = () => ({ x: 0, y: 0, w: stage.width, h: stage.height });

function layoutStage() {
  if (!video) return;
  const maxW = stage.parentElement.clientWidth, maxH = Math.max(240, innerHeight * 0.55);
  const ar = video.width / video.height;
  const w = Math.min(maxW, maxH * ar), h = w / ar;
  stage.style.width = `${w}px`; stage.style.height = `${h}px`;
  dpr = Math.min(2, devicePixelRatio || 1);
  stage.width = Math.round(w * dpr); stage.height = Math.round(h * dpr);
  draw();
}
addEventListener('resize', layoutStage);

function draw() {
  if (!video || $('secEdit').hidden) return;
  const fr = frameRect();
  sctx.drawImage(videoEl, 0, 0, fr.w, fr.h);
  drawOverlay(sctx, fr, now(), scene(), {
    dpr,
    selectedId: tab === 'blur' && !playing ? selectedId : null,
    songSelected: tab === 'song' && !playing,
  });
  $('timeText').textContent = `${fmt(now())} / ${fmt(dur())}`;
  if (!seeking) $('seek').value = String(Math.round(now() / dur() * 10000));
}

function loop() {
  if (!playing) return;
  draw();
  videoEl.requestVideoFrameCallback(loop);
}
function play() {
  if (videoEl.ended) videoEl.currentTime = 0;
  videoEl.muted = false;
  videoEl.play().then(() => { playing = true; $('btnPlay').textContent = '停止'; loop(); });
}
function pause() {
  videoEl.pause(); playing = false; $('btnPlay').textContent = '再生';
  draw();
}
videoEl.onended = pause;
videoEl.onseeked = draw;
const seekTo = (t) => { videoEl.currentTime = Math.max(0, Math.min(dur() - 0.001, t)); };
$('btnPlay').onclick = () => (playing ? pause() : play());
$('btnStepBack').onclick = () => { pause(); seekTo(now() - 1 / video.fps); };
$('btnStepFwd').onclick = () => { pause(); seekTo(now() + 1 / video.fps); };
$('seek').oninput = (e) => { seeking = true; if (playing) pause(); seekTo(e.target.value / 10000 * dur()); };
$('seek').onchange = () => { seeking = false; };

for (const b of document.querySelectorAll('.tab')) {
  b.onclick = () => {
    tab = b.dataset.tab;
    for (const x of document.querySelectorAll('.tab')) x.classList.toggle('on', x === b);
    $('tabBlur').hidden = tab !== 'blur';
    $('tabSong').hidden = tab !== 'song';
    $('tabTrim').hidden = tab !== 'trim';
    draw();
  };
}

function enterEdit() {
  show('secEdit');
  layoutStage();
  useFont();
  renderBlur(); renderSong(); renderTrim(); renderTimeline();
}

/** 再生バーの下：ぼかしの表示範囲と、頭出しで切る部分 */
function renderTimeline() {
  const tl = $('timeline');
  tl.innerHTML = '';
  const bar = (cls, a, b) => {
    const s = document.createElement('span');
    s.className = cls;
    s.style.left = `${(a / dur()) * 100}%`;
    s.style.width = `${((b - a) / dur()) * 100}%`;
    tl.append(s);
  };
  for (const rg of regions) bar('region', rg.start, rg.end);
  if (trimStart() > 0) bar('trimcut', 0, trimStart());
}

// ---------- ぼかし ----------
function renderBlur() {
  for (const b of document.querySelectorAll('#strengthSeg button')) b.classList.toggle('on', Number(b.dataset.s) === settings.strength);
  const list = $('regionList');
  list.innerHTML = '';
  regions.forEach((rg, i) => {
    const b = document.createElement('button');
    b.className = 'chip' + (rg.id === selectedId ? ' on' : '');
    b.textContent = `ぼかし${i + 1}　${fmt(rg.start)}〜${fmt(rg.end)}`;
    b.onclick = () => {
      selectedId = rg.id;
      if (!visibleAt(rg, now())) { pause(); seekTo(rg.start); }
      changed();
    };
    list.append(b);
  });
  $('regionTools').hidden = !selected();
}
function changed() { renderBlur(); renderTimeline(); draw(); }

for (const b of document.querySelectorAll('#strengthSeg button')) {
  b.onclick = () => { settings.strength = Number(b.dataset.s); persist(); changed(); };
}
$('btnAddBlur').onclick = () => {
  pause();
  const rg = createRegion(now(), dur());
  regions.push(rg);
  selectedId = rg.id;
  changed();
};
$('rgStart').onclick = () => {
  const rg = selected();
  rg.start = now();
  if (rg.end <= rg.start) rg.end = dur();
  changed();
};
$('rgEnd').onclick = () => {
  const rg = selected();
  rg.end = now();
  if (rg.start >= rg.end) rg.start = 0;
  changed();
};
$('rgDelete').onclick = () => {
  regions = regions.filter((r) => r.id !== selectedId);
  selectedId = null;
  changed();
};

// ---------- 曲名 ----------
function renderSong() {
  $('songTitle').value = song.title;
  $('songArtist').value = song.artist;
  for (const b of document.querySelectorAll('#colorSeg button')) b.classList.toggle('on', b.dataset.c === settings.style.color);
  $('songSize').value = String(settings.style.size);
  const fl = $('fontList');
  fl.innerHTML = '';
  for (const f of FONTS) {
    const b = document.createElement('button');
    b.className = 'chip' + (f.id === settings.style.font ? ' on' : '');
    b.textContent = f.name;
    b.onclick = () => { settings.style.font = f.id; persist(); renderSong(); useFont(); };
    fl.append(b);
  }
  const list = $('tplList');
  list.innerHTML = '';
  settings.templates.forEach((tp, i) => {
    const w = document.createElement('span');
    w.className = 'tpl';
    const a = document.createElement('button');
    a.textContent = tp.name;
    a.onclick = () => { settings.style = { ...tp.style }; persist(); renderSong(); useFont(); };
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '×';
    x.onclick = () => { if (confirm(`テンプレ「${tp.name}」を削除しますか？`)) { settings.templates.splice(i, 1); persist(); renderSong(); } };
    w.append(a, x);
    list.append(w);
  });
}
/** 今のフォントを読み込んでから描き直す */
function useFont() {
  draw();
  loadFont(settings.style.font).then(draw, () => alert('フォントを読み込めませんでした。ネットにつながっているときにもう一度選んでください。'));
}
$('songTitle').oninput = (e) => { song.title = e.target.value; draw(); };
$('songArtist').oninput = (e) => { song.artist = e.target.value; draw(); };
for (const b of document.querySelectorAll('#colorSeg button')) {
  b.onclick = () => { settings.style.color = b.dataset.c; persist(); renderSong(); draw(); };
}
$('songSize').oninput = (e) => { settings.style.size = Number(e.target.value); persist(); draw(); };
$('btnSaveTpl').onclick = () => {
  const name = (prompt('テンプレの名前', `テンプレ${settings.templates.length + 1}`) || '').trim();
  if (!name) return;
  const tp = { name, style: { ...settings.style } };
  const i = settings.templates.findIndex((x) => x.name === name);
  if (i < 0) settings.templates.push(tp);
  else if (confirm(`「${name}」を上書きしますか？`)) settings.templates[i] = tp;
  else return;
  persist(); renderSong();
};

// ---------- 映像の上の指操作 ----------
// ぼかし：1本指で移動、右下の丸で大きさ、2本指で移動＋大きさ。動かした時刻にキーフレームが付く。
// 曲名：ドラッグで移動。
const pointers = new Map();
let gesture = null;
function stagePoint(ev) {
  const r = stage.getBoundingClientRect();
  return { x: (ev.clientX - r.left) * stage.width / r.width, y: (ev.clientY - r.top) * stage.height / r.height };
}
stage.onpointerdown = (ev) => {
  if (tab === 'trim') return;
  stage.setPointerCapture(ev.pointerId);
  const p = stagePoint(ev);
  pointers.set(ev.pointerId, p);
  if (playing) pause();
  const t = now(), fr = frameRect();
  if (tab === 'song') {
    gesture = songBox(sctx, fr, song, settings.style) ? { type: 'song', p0: p, base: { ...settings.style } } : null;
    return;
  }
  const sel = selected();
  if (pointers.size === 2) {
    if (!sel || !visibleAt(sel, t)) return;
    const [a, b] = pointers.values();
    gesture = { type: 'pinch', rg: sel, t, d0: Math.hypot(b.x - a.x, b.y - a.y), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    return;
  }
  if (sel && visibleAt(sel, t)) {
    const hs = handles(sel, t, fr);
    for (const type of ['size', 'w', 'h']) {
      const h = hs[type];
      if (Math.hypot(p.x - h.x, p.y - h.y) <= BLUR.HANDLE_R * dpr) {
        gesture = { type, rg: sel, t, p0: p, c: { x: hs.g.cx, y: hs.g.cy } };
        return;
      }
    }
  }
  const hit = regions.findLast((rg) => visibleAt(rg, t) && hitRegion(rg, t, fr, p.x, p.y));
  selectedId = hit ? hit.id : null;
  gesture = hit ? { type: 'move', rg: hit, t, p0: p } : null;
  changed();
};
stage.onpointermove = (ev) => {
  if (!pointers.has(ev.pointerId)) return;
  const p = stagePoint(ev);
  pointers.set(ev.pointerId, p);
  const g = gesture;
  if (!g) return;
  const fr = frameRect();
  if (g.type === 'song') {
    settings.style.x = Math.max(0.05, Math.min(0.95, g.base.x + (p.x - g.p0.x) / fr.w));
    settings.style.y = Math.max(0.03, Math.min(0.97, g.base.y + (p.y - g.p0.y) / fr.h));
    draw();
    return;
  }
  if (!g.key) {
    if (g.type !== 'pinch' && Math.hypot(p.x - g.p0.x, p.y - g.p0.y) < 4 * dpr) return; // タップだけなら動かさない
    g.key = ensureKey(g.rg, g.t, video.fps);
    g.base = { ...g.key };
  }
  const k = g.key, b = g.base;
  if (g.type === 'move') {
    k.x = b.x + (p.x - g.p0.x) / fr.w;
    k.y = b.y + (p.y - g.p0.y) / fr.h;
  } else if (g.type === 'size') {
    k.s = clampSize(b.s * Math.hypot(p.x - g.c.x, p.y - g.c.y) / Math.max(1, Math.hypot(g.p0.x - g.c.x, g.p0.y - g.c.y)));
  } else if (g.type === 'w') { // 横幅だけ変える（高さはそのまま）
    k.s = clampSize(b.s * Math.abs(p.x - g.c.x) / Math.max(1, g.p0.x - g.c.x));
    k.a = clampAspect(b.a * b.s / k.s);
  } else if (g.type === 'h') { // 高さだけ変える
    k.a = clampAspect(b.a * Math.abs(p.y - g.c.y) / Math.max(1, g.p0.y - g.c.y));
  } else if (pointers.size >= 2) {
    const [a, c] = pointers.values();
    k.s = clampSize(b.s * Math.hypot(c.x - a.x, c.y - a.y) / Math.max(1, g.d0));
    k.x = b.x + ((a.x + c.x) / 2 - g.m0.x) / fr.w;
    k.y = b.y + ((a.y + c.y) / 2 - g.m0.y) / fr.h;
  }
  draw();
};
stage.onpointerup = stage.onpointercancel = (ev) => {
  pointers.delete(ev.pointerId);
  if (gesture && gesture.type === 'song') persist();
  if (pointers.size === 0 || (gesture && gesture.type === 'pinch')) gesture = null;
};

// ---------- 頭出し ----------
function renderTrim() {
  $('trimOn').checked = trim.on;
  $('trimInfo').textContent = trim.status + (trim.on ? `　→ ${fmt(trim.start)} から書き出し` : '　→ 頭は切りません');
}
const setTrim = (t) => {
  trim.on = trim.manual = true;
  trim.start =Math.max(0, Math.min(dur() - 0.1, t));
  renderTrim(); renderTimeline();
  pause(); seekTo(trim.start);
};
$('trimOn').onchange = (e) => { trim.on = e.target.checked; renderTrim(); renderTimeline(); };
$('trimEarlier').onclick = () => setTrim(trim.start - 0.05);
$('trimLater').onclick = () => setTrim(trim.start + 0.05);
$('trimHere').onclick = () => setTrim(now());

// ---------- 書き出し ----------
let wakeLock = null;
$('btnToExport').onclick = async () => {
  pause();
  if (!regions.length && !confirm('ぼかしがありません。このまま書き出しますか？')) return;
  show('secExport');
  $('expResult').hidden = true;
  $('expProgressWrap').hidden = false;
  $('expBar').style.width = '0%';
  $('expText').textContent = '準備中…';
  abort = new AbortController();
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* 非対応なら無視 */ }
  try {
    await loadFont(settings.style.font);
    const t0 = performance.now();
    const blob = await exportVideo(video.file, scene(), {
      start: trimStart(),
      signal: abort.signal,
      onProgress: (p) => {
        $('expBar').style.width = `${p * 100}%`;
        const el = (performance.now() - t0) / 1000;
        $('expText').textContent = `${Math.round(p * 100)}%` + (p > 0.03 ? `　残り約 ${Math.ceil(el / p - el)} 秒` : '');
      },
    });
    if (result) URL.revokeObjectURL($('resultVideo').src);
    result = blob;
    $('resultVideo').src = URL.createObjectURL(blob);
    $('expProgressWrap').hidden = true;
    $('expResult').hidden = false;
  } catch (err) {
    if (err.name !== 'AbortError') alert('書き出しに失敗しました：' + err.message);
    enterEdit();
  } finally {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
  }
};
$('btnCancelExport').onclick = () => abort.abort();
$('btnBackEdit').onclick = enterEdit;
$('btnShare').onclick = () => {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  share(result, `${video.file.name.replace(/\.[^.]+$/, '')}_${ymd}`);
};

// ---------- 起動 ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
