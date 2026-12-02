import { CHARACTERS, CHAR_ORDER, RARE_PALETTES, drawCharacterCard } from './characters.js';
import { loadSettings, saveSettings } from './storage.js';
import { todaysCharacter, tokyoDateString } from './daily.js';
import { openVideo, closeVideo, estimateShootingMode } from './media.js';
import { drawOverlay } from './render.js';
import {
  createStamp, cloneStamp, valueAt, ensureKey, keyAt, deleteKey, visibleAt,
  hitStamp, handlePos, clampSize, STAMP,
} from './stamps.js';
import { Darkener, DARK } from './background.js';
import { analyzeDepth } from './depth.js';
import { findFirstHit, HIT } from './audio.js';
import { exportVideo, shareOrSave, saveFile, webCodecsAvailable } from './export.js';

const $ = (id) => document.getElementById(id);

const S = {
  settings: loadSettings(),
  daily: null,
  video: null,
  mode: 'fixed',
  luma: null,
  stamps: [],
  selectedId: null,
  darkener: null,
  bg: { enabled: true, strength: DARK.DEFAULT_STRENGTH, polygon: null, depth: null, depthRunning: null },
  trim: { enabled: true, hit: null, lead: HIT.DEFAULT_LEAD, manual: null, status: 'idle' },
  result: null,
  abort: null,
  tab: 'stamp',
};

// ---------- 共通 ----------
function fmt(t) {
  if (!isFinite(t)) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
function show(id, step) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  for (const li of document.querySelectorAll('#steps li')) {
    const n = Number(li.dataset.step);
    li.classList.toggle('on', n === step);
    li.classList.toggle('done', n < step);
  }
  window.scrollTo(0, 0);
}
function persist() { saveSettings(S.settings); }
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* 対応していない端末は無視 */ }
}
function charName(id) { return id === 'all' ? '全員集合' : CHARACTERS[id].name; }
const dur = () => (S.video ? S.video.duration : 0);
const fps = () => (S.video ? S.video.fps : 30);

function trimStart() {
  const tr = S.trim;
  if (!tr.enabled) return 0;
  if (tr.manual != null) return tr.manual;
  if (tr.hit == null) return 0;
  return Math.max(0, tr.hit - tr.lead);
}

function scene() {
  return {
    stamps: S.stamps,
    daily: { char: S.daily.char, rare: S.daily.rare },
    logo: S.settings.logo,
    darkener: S.darkener,
    dark: {
      enabled: S.bg.enabled,
      mode: S.mode,
      strength: S.bg.strength,
      luma: S.luma,
      depth: S.bg.depth,
    },
  };
}

// ---------- 今日のキャラ ----------
function drawCard(canvas, id, rare) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (id === 'all') {
    const cell = canvas.width / 3;
    CHAR_ORDER.forEach((cid, i) => drawCharacterCard(ctx, cid, (i % 3) * cell, Math.floor(i / 3) * cell + cell * 0.5, cell, { rare }));
  } else if (id === 'rect') {
    const s = canvas.width;
    ctx.fillStyle = '#141414';
    ctx.fillRect(s * 0.25, s * 0.2, s * 0.5, s * 0.6);
    ctx.strokeStyle = '#666'; ctx.lineWidth = Math.max(1, s / 60);
    ctx.strokeRect(s * 0.25, s * 0.2, s * 0.5, s * 0.6);
  } else {
    drawCharacterCard(ctx, id, 0, 0, canvas.width, { rare });
  }
}
function refreshToday() {
  S.daily = todaysCharacter(S.settings);
  const d = S.daily;
  $('todayDate').textContent = `${d.date}（日本時間）の キャラ`;
  $('todayName').textContent = charName(d.char);
  const reasons = { cycle: '順番', random: 'ランダム', special: '特別な日' + (d.note ? `：${d.note}` : ''), manual: '手動で選択' };
  $('todayReason').textContent = reasons[d.reason] || '';
  $('todayRare').hidden = !d.rare;
  $('todayRare').textContent = d.rare && d.char !== 'all' ? `レア：${RARE_PALETTES[d.char].label}` : 'レア色';
  drawCard($('todayCanvas'), d.char, d.rare);
  buildAddStrip();
}

function openPicker() {
  const grid = $('pickGrid');
  grid.innerHTML = '';
  for (const id of [...CHAR_ORDER, 'all']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = S.daily.char === id ? 'on' : '';
    const c = document.createElement('canvas');
    c.width = c.height = 180;
    drawCard(c, id, S.daily.rare);
    const lb = document.createElement('div');
    lb.textContent = charName(id);
    b.append(c, lb);
    b.onclick = () => {
      S.settings.todayOverride = { date: tokyoDateString(), char: id };
      persist(); refreshToday(); $('dlgPick').close();
    };
    grid.append(b);
  }
  $('dlgPick').showModal();
}
$('btnPickChar').onclick = openPicker;
$('pickReset').onclick = () => { S.settings.todayOverride = null; persist(); refreshToday(); $('dlgPick').close(); };

// ---------- 設定 ----------
function fillCharSelect(sel, withAll) {
  sel.innerHTML = '';
  for (const id of [...CHAR_ORDER, ...(withAll ? ['all'] : [])]) {
    const o = document.createElement('option');
    o.value = id; o.textContent = charName(id);
    sel.append(o);
  }
}
function renderSpecialList() {
  const ul = $('specialList');
  ul.innerHTML = '';
  if (!S.settings.specialDays.length) {
    const li = document.createElement('li'); li.className = 'muted small'; li.textContent = 'まだありません'; ul.append(li);
  }
  S.settings.specialDays.forEach((sp, i) => {
    const li = document.createElement('li');
    const label = sp.date.length === 5 ? `毎年 ${Number(sp.date.slice(0, 2))}/${Number(sp.date.slice(3))}` : sp.date;
    const span = document.createElement('span');
    span.textContent = `${label}：${charName(sp.char)}`;
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'link-btn'; del.textContent = '削除';
    del.onclick = () => { S.settings.specialDays.splice(i, 1); persist(); renderSpecialList(); refreshToday(); };
    li.append(span, del);
    ul.append(li);
  });
}
$('btnSettings').onclick = () => {
  const s = S.settings;
  $('setDailyMode').value = s.dailyMode;
  $('setLogoOn').checked = s.logo.enabled;
  $('setLogoText').value = s.logo.text;
  $('setLogoPos').value = s.logo.position;
  fillCharSelect($('spChar'), true);
  $('spDate').value = tokyoDateString();
  renderSpecialList();
  $('dlgSettings').showModal();
};
$('setDailyMode').onchange = (e) => { S.settings.dailyMode = e.target.value; persist(); refreshToday(); };
$('setLogoOn').onchange = (e) => { S.settings.logo.enabled = e.target.checked; persist(); renderStage(); };
$('setLogoText').oninput = (e) => { S.settings.logo.text = e.target.value; persist(); renderStage(); };
$('setLogoPos').onchange = (e) => { S.settings.logo.position = e.target.value; persist(); renderStage(); };
$('spAdd').onclick = () => {
  const d = $('spDate').value;
  if (!d) return;
  const date = $('spYearly').checked ? d.slice(5) : d;
  S.settings.specialDays = S.settings.specialDays.filter((x) => x.date !== date);
  S.settings.specialDays.push({ date, char: $('spChar').value });
  S.settings.specialDays.sort((a, b) => a.date.localeCompare(b.date));
  persist(); renderSpecialList(); refreshToday();
};
$('dlgSettings').addEventListener('close', () => { refreshToday(); renderStage(); });

// ---------- 1. 動画を選ぶ ----------
const videoEl = $('srcVideo');
$('fileInput').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  refreshToday();
  if (S.abort) S.abort.abort();
  closeVideo(S.video);
  S.video = null; S.stamps = []; S.selectedId = null; S.luma = null;
  S.bg = { enabled: true, strength: DARK.DEFAULT_STRENGTH, polygon: null, depth: null, depthRunning: null };
  S.trim = { enabled: true, hit: null, lead: HIT.DEFAULT_LEAD, manual: null, status: 'idle' };
  show('secMode', 2);
  $('modeGuess').textContent = '動画を読み込んでいます…';
  $('btnToEdit').disabled = true;
  try {
    S.video = await openVideo(file, videoEl);
  } catch (err) {
    alert(err.message || String(err));
    show('secHome', 1);
    return;
  }
  const v = S.video;
  $('videoInfo').textContent = `${file.name}　${v.width}×${v.height}　${fmt(v.duration)}　${Math.round(v.fps)}fps` + (v.canDecode ? '' : '（互換モード）');
  S.darkener = new Darkener(v.width, v.height);
  S.darkener.init(); // 人物切り抜きモデルを先に読み込んでおく
  setMode('fixed');
  $('modeGuess').textContent = '揺れ具合を調べています…';
  try {
    const g = await estimateShootingMode(v);
    S.luma = g.luma;
    setMode(g.mode);
    $('modeGuess').textContent = `推測：${g.mode === 'fixed' ? '固定（揺れが少ない）' : 'POV（よく揺れている）'}。違っていたら選び直してください。`;
  } catch (err) {
    console.warn(err);
    $('modeGuess').textContent = '撮り方を推測できませんでした。選んでください。';
  }
  $('btnToEdit').disabled = false;
};

function setMode(mode) {
  S.mode = mode;
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === mode;
  for (const b of document.querySelectorAll('.segbtn')) b.classList.toggle('on', b.dataset.mode === mode);
}
for (const r of document.querySelectorAll('input[name=mode]')) r.onchange = () => setMode(r.value);
$('btnBackHome').onclick = () => show('secHome', 1);
$('btnToEdit').onclick = () => {
  enterEdit();
  startTrimDetection();
  if (S.mode === 'pov' && S.bg.enabled) startDepth();
};

// ---------- 3. 編集 ----------
const stage = $('stage');
const sctx = stage.getContext('2d');
let dpr = 1;
const frameRect = () => ({ x: 0, y: 0, w: stage.width, h: stage.height });

function layoutStage() {
  if (!S.video) return;
  const wrapW = stage.parentElement.clientWidth || 360;
  const maxH = Math.max(240, window.innerHeight * 0.56);
  const ar = S.video.width / S.video.height;
  let h = maxH, w = h * ar;
  if (w > wrapW) { w = wrapW; h = w / ar; }
  stage.style.width = `${w}px`; stage.style.height = `${h}px`;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  stage.width = Math.round(w * dpr); stage.height = Math.round(h * dpr);
  renderStage();
}
window.addEventListener('resize', layoutStage);

let comparing = false;
let lasso = null; // なぞり中の点列（null = なぞりモードでない）
function renderStage() {
  if (!S.video || $('secEdit').hidden) return;
  const fr = frameRect();
  sctx.fillStyle = '#000'; sctx.fillRect(0, 0, fr.w, fr.h);
  if (videoEl.readyState >= 2) sctx.drawImage(videoEl, 0, 0, fr.w, fr.h);
  const t = videoEl.currentTime;
  const showPoly = S.tab === 'bg' && S.mode === 'fixed';
  drawOverlay(sctx, fr, t, scene(), {
    noDark: comparing || lasso != null,
    selectedId: S.tab === 'stamp' ? S.selectedId : null,
    dpr,
    polygon: showPoly && !lasso ? S.bg.polygon : null,
    polygonDraft: lasso,
  });
  $('timeText').textContent = `${fmt(t)} / ${fmt(dur())}`;
  if (!seeking) $('seek').value = String(Math.round(t / dur() * 10000));
  updateKeyBar();
}

let playing = false;
let playStopAt = null;
function loop() {
  if (!playing) return;
  if (playStopAt != null && videoEl.currentTime >= playStopAt) { pause(); return; }
  renderStage();
  if (videoEl.requestVideoFrameCallback) videoEl.requestVideoFrameCallback(loop); else requestAnimationFrame(loop);
}
function play() {
  if (videoEl.ended) videoEl.currentTime = 0;
  videoEl.play().then(() => { playing = true; $('btnPlay').textContent = '一時停止'; loop(); }).catch((e) => console.warn(e));
}
function pause() {
  videoEl.pause(); playing = false; playStopAt = null; $('btnPlay').textContent = '再生'; renderStage(); renderStampPanel();
}
videoEl.addEventListener('ended', () => { playing = false; $('btnPlay').textContent = '再生'; renderStage(); });
videoEl.addEventListener('seeked', () => { renderStage(); renderStampPanel(); });
function seekTo(t) {
  videoEl.currentTime = Math.max(0, Math.min(dur() - 0.001, t));
}
$('btnPlay').onclick = () => (playing ? pause() : play());
$('btnStepBack').onclick = () => { pause(); seekTo(videoEl.currentTime - 1 / fps()); };
$('btnStepFwd').onclick = () => { pause(); seekTo(videoEl.currentTime + 1 / fps()); };
$('btnMute').onclick = () => { videoEl.muted = !videoEl.muted; $('btnMute').textContent = videoEl.muted ? '消音' : '音あり'; };
let seeking = false;
$('seek').addEventListener('input', (e) => { seeking = true; if (playing) pause(); seekTo(Number(e.target.value) / 10000 * dur()); });
$('seek').addEventListener('change', () => { seeking = false; });

// 比較ボタン（押している間だけ加工前）
const cmp = $('btnCompare');
const cmpOn = (e) => { e.preventDefault(); comparing = true; cmp.classList.add('on'); renderStage(); };
const cmpOff = () => { if (!comparing) return; comparing = false; cmp.classList.remove('on'); renderStage(); };
cmp.addEventListener('pointerdown', cmpOn);
cmp.addEventListener('pointerup', cmpOff);
cmp.addEventListener('pointercancel', cmpOff);
cmp.addEventListener('pointerleave', cmpOff);
cmp.addEventListener('contextmenu', (e) => e.preventDefault());

// タブ
for (const b of document.querySelectorAll('.tab')) {
  b.onclick = () => setTab(b.dataset.tab);
}
function setTab(tab) {
  S.tab = tab;
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.tab === tab);
  $('tabStamp').hidden = tab !== 'stamp';
  $('tabBg').hidden = tab !== 'bg';
  $('tabTrim').hidden = tab !== 'trim';
  if (tab !== 'bg') endLasso(false);
  renderBgPanel(); renderTrimPanel(); renderStampPanel();
  renderStage();
}

function enterEdit() {
  show('secEdit', 3);
  videoEl.muted = false;
  $('btnMute').textContent = '音あり';
  layoutStage();
  setTab(S.tab);
  renderStampList();
  renderTimeline();
  if (videoEl.currentTime !== 0 && !S.stamps.length) seekTo(0); else renderStage();
}

// ----- タイムライン -----
function renderTimeline() {
  const tl = $('timeline');
  tl.innerHTML = '';
  const D = dur() || 1;
  const add = (cls, a, b) => {
    const s = document.createElement('span');
    s.className = cls;
    s.style.left = `${(a / D) * 100}%`;
    s.style.width = `${Math.max(0.3, ((b - a) / D) * 100)}%`;
    tl.append(s);
  };
  for (const st of S.stamps) add('stamp', st.start, st.end);
  const ts = trimStart();
  if (ts > 0) add('trimcut', 0, ts);
  const sel = selected();
  if (sel) for (const k of sel.keys) {
    const s = document.createElement('span');
    s.className = 'tkey'; s.style.left = `${(k.t / D) * 100}%`;
    tl.append(s);
  }
}

// ----- スタンプ -----
function selected() { return S.stamps.find((s) => s.id === S.selectedId) || null; }

function buildAddStrip() {
  const strip = $('addStrip');
  if (!strip) return;
  strip.innerHTML = '';
  const today = S.daily ? S.daily.char : null;
  const order = today && today !== 'all' ? [today, ...CHAR_ORDER.filter((c) => c !== today)] : CHAR_ORDER;
  for (const id of [...order, 'rect']) {
    const b = document.createElement('button');
    b.type = 'button';
    const c = document.createElement('canvas');
    c.width = c.height = 112;
    drawCard(c, id, S.daily && S.daily.rare && id === today);
    const lb = document.createElement('div');
    lb.textContent = id === 'rect' ? '四角' : CHARACTERS[id].name;
    b.append(c, lb);
    if (id === today) { const m = document.createElement('span'); m.className = 'today-mark'; m.textContent = '今日'; b.append(m); }
    b.onclick = () => addStamp(id);
    strip.append(b);
  }
}
function addStamp(id) {
  if (!S.video) return;
  pause();
  const t = videoEl.currentTime;
  const ar = S.video.width / S.video.height;
  // 選んでいるスタンプがあれば、その近くに置く
  const prev = selected();
  const pv = prev && visibleAt(prev, t) ? valueAt(prev, t) : null;
  const opts = pv ? { x: Math.min(0.85, pv.x + 0.08), y: Math.min(0.9, pv.y + 0.08 * ar), s: pv.s } : {};
  const st = id === 'rect'
    ? createStamp('rect', null, t, dur(), { ...opts, s: opts.s || 0.25 })
    : createStamp('char', id, t, dur(), opts);
  if (id === 'rect') st.aspect = 1.0;
  S.stamps.push(st);
  S.selectedId = st.id;
  afterStampChange();
}

function renderStampList() {
  const list = $('stampList');
  list.innerHTML = '';
  S.stamps.forEach((st, i) => {
    const b = document.createElement('button');
    b.className = 'chip' + (st.id === S.selectedId ? ' on' : '');
    b.textContent = `${i + 1}. ${st.kind === 'rect' ? '四角' : CHARACTERS[st.char].name}　${fmt(st.start)}〜${fmt(st.end)}`;
    b.onclick = () => {
      S.selectedId = st.id;
      if (!visibleAt(st, videoEl.currentTime)) { pause(); seekTo(st.start); }
      afterStampChange();
    };
    list.append(b);
  });
}

function renderStampPanel() {
  const st = selected();
  const p = $('stampPanel');
  if (!st) { p.hidden = true; return; }
  p.hidden = false;
  const idx = S.stamps.indexOf(st) + 1;
  $('stTitle').textContent = `スタンプ ${idx}（${st.kind === 'rect' ? '四角' : CHARACTERS[st.char].name}）`;
  $('stCharRow').hidden = st.kind !== 'char';
  $('stRectRow').hidden = st.kind !== 'rect';
  if (st.kind === 'char') $('stChar').value = st.char;
  else { $('stColor').value = st.color; $('stAspect').value = String(st.aspect); }
  $('stRange').textContent = `${fmt(st.start)}〜${fmt(st.end)}　◆${st.keys.length}個`;
  const t = videoEl.currentTime;
  $('kDel').disabled = !keyAt(st, t, fps()) || st.keys.length <= 1;
  $('kPrev').disabled = !st.keys.some((k) => k.t < t - 1e-3);
  $('kNext').disabled = !st.keys.some((k) => k.t > t + 1e-3);
  updateKeyBar();
}
function updateKeyBar() {
  const st = selected();
  const bar = $('keyBar');
  if (!st || $('stampPanel').hidden) return;
  const D = dur() || 1;
  const t = videoEl.currentTime;
  const sig = `${st.id}|${st.start}|${st.end}|${st.keys.map((k) => k.t.toFixed(3)).join(',')}`;
  if (bar.dataset.sig !== sig) {
    bar.dataset.sig = sig;
    bar.innerHTML = '';
    const r = document.createElement('div');
    r.className = 'range';
    r.style.left = `${(st.start / D) * 100}%`;
    r.style.width = `${((st.end - st.start) / D) * 100}%`;
    bar.append(r);
    for (const k of st.keys) {
      const d = document.createElement('div');
      d.className = 'key';
      d.style.left = `${(k.t / D) * 100}%`;
      d.dataset.t = String(k.t);
      d.onclick = (e) => { e.stopPropagation(); pause(); seekTo(k.t); };
      bar.append(d);
    }
    const now = document.createElement('div');
    now.className = 'now';
    bar.append(now);
  }
  bar.querySelector('.now').style.left = `${(t / D) * 100}%`;
  const eps = STAMP.KEY_EPS_FRAMES / fps();
  for (const d of bar.querySelectorAll('.key')) d.classList.toggle('cur', Math.abs(Number(d.dataset.t) - t) <= eps);
}
$('keyBar').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  pause(); seekTo((e.clientX - r.left) / r.width * dur());
});
function afterStampChange() {
  renderStampList(); renderStampPanel(); renderTimeline(); renderStage();
}
$('stClose').onclick = () => { S.selectedId = null; afterStampChange(); };
$('stChar').onchange = (e) => { const st = selected(); if (st) { st.char = e.target.value; afterStampChange(); } };
$('stColor').onchange = (e) => { const st = selected(); if (st) { st.color = e.target.value; renderStage(); } };
$('stAspect').oninput = (e) => { const st = selected(); if (st) { st.aspect = Number(e.target.value); renderStage(); } };
$('kPrev').onclick = () => {
  const st = selected(); if (!st) return;
  const t = videoEl.currentTime;
  const k = [...st.keys].reverse().find((x) => x.t < t - 1e-3);
  if (k) { pause(); seekTo(k.t); }
};
$('kNext').onclick = () => {
  const st = selected(); if (!st) return;
  const t = videoEl.currentTime;
  const k = st.keys.find((x) => x.t > t + 1e-3);
  if (k) { pause(); seekTo(k.t); }
};
$('kDel').onclick = () => {
  const st = selected(); if (!st) return;
  const k = keyAt(st, videoEl.currentTime, fps());
  if (k && deleteKey(st, k)) afterStampChange();
};
$('stStart').onclick = () => {
  const st = selected(); if (!st) return;
  const t = videoEl.currentTime;
  st.start = t; if (st.end <= t) st.end = Math.min(dur(), t + 1);
  afterStampChange();
};
$('stEnd').onclick = () => {
  const st = selected(); if (!st) return;
  const t = videoEl.currentTime;
  st.end = t; if (st.start >= t) st.start = Math.max(0, t - 1);
  afterStampChange();
};
$('stToEnd').onclick = () => { const st = selected(); if (st) { st.end = dur(); afterStampChange(); } };
$('stDup').onclick = () => {
  const st = selected(); if (!st) return;
  const c = cloneStamp(st);
  for (const k of c.keys) k.x = Math.min(0.95, k.x + 0.05);
  S.stamps.push(c); S.selectedId = c.id; afterStampChange();
};
$('stDelete').onclick = () => {
  const st = selected(); if (!st) return;
  if (!confirm('このスタンプを削除しますか？')) return;
  S.stamps = S.stamps.filter((x) => x !== st); S.selectedId = null; afterStampChange();
};

// ----- 映像上の指操作 -----
const pointers = new Map();
let gesture = null;
function stagePoint(ev) {
  const r = stage.getBoundingClientRect();
  return { x: (ev.clientX - r.left) * stage.width / r.width, y: (ev.clientY - r.top) * stage.height / r.height };
}
stage.addEventListener('pointerdown', (ev) => {
  if (!S.video) return;
  ev.preventDefault();
  stage.setPointerCapture(ev.pointerId);
  pointers.set(ev.pointerId, stagePoint(ev));
  if (playing) pause();
  if (lasso) { lasso.push(normPoint(stagePoint(ev))); renderStage(); return; }
  if (S.tab !== 'stamp') return;
  const t = videoEl.currentTime;
  const fr = frameRect();
  if (pointers.size === 2) {
    const st = selected();
    if (!st || !visibleAt(st, t)) return;
    const [a, b] = [...pointers.values()];
    gesture = { type: 'pinch', st, t, d0: Math.hypot(b.x - a.x, b.y - a.y), a0: Math.atan2(b.y - a.y, b.x - a.x), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, base: null };
    return;
  }
  const p = stagePoint(ev);
  const sel = selected();
  if (sel && visibleAt(sel, t)) {
    const h = handlePos(sel, t, fr);
    if (Math.hypot(p.x - h.x, p.y - h.y) <= STAMP.HANDLE_R * dpr) {
      gesture = { type: 'handle', st: sel, t, p0: p, c: { x: h.g.cx, y: h.g.cy }, base: null };
      return;
    }
  }
  // 上に描かれているものから順に
  const hit = [...S.stamps].reverse().find((st) => visibleAt(st, t) && hitStamp(st, t, fr, p.x, p.y));
  if (hit) {
    S.selectedId = hit.id;
    gesture = { type: 'move', st: hit, t, p0: p, base: null };
    afterStampChange();
  } else if (S.selectedId != null) {
    S.selectedId = null;
    afterStampChange();
  }
});
stage.addEventListener('pointermove', (ev) => {
  if (!pointers.has(ev.pointerId)) return;
  const p = stagePoint(ev);
  pointers.set(ev.pointerId, p);
  if (lasso) {
    const q = normPoint(p), last = lasso[lasso.length - 1];
    if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 0.008) { lasso.push(q); renderStage(); }
    return;
  }
  if (!gesture) return;
  const fr = frameRect();
  const g = gesture;
  if (!g.base) {
    if (g.type !== 'pinch' && Math.hypot(p.x - g.p0.x, p.y - g.p0.y) < 4 * dpr) return;
    // 動かし始めたら、その時刻にキーフレームを自動で付ける
    g.key = ensureKey(g.st, g.t, fps());
    g.base = { ...g.key };
  }
  const k = g.key, b = g.base;
  if (g.type === 'move') {
    k.x = b.x + (p.x - g.p0.x) / fr.w;
    k.y = b.y + (p.y - g.p0.y) / fr.h;
  } else if (g.type === 'handle') {
    const d0 = Math.hypot(g.p0.x - g.c.x, g.p0.y - g.c.y), d1 = Math.hypot(p.x - g.c.x, p.y - g.c.y);
    k.s = clampSize(b.s * d1 / Math.max(1, d0));
    k.r = b.r + Math.atan2(p.y - g.c.y, p.x - g.c.x) - Math.atan2(g.p0.y - g.c.y, g.p0.x - g.c.x);
  } else if (g.type === 'pinch' && pointers.size >= 2) {
    const [a, c] = [...pointers.values()];
    const d = Math.hypot(c.x - a.x, c.y - a.y), ang = Math.atan2(c.y - a.y, c.x - a.x);
    const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
    k.s = clampSize(b.s * d / Math.max(1, g.d0));
    k.r = b.r + ang - g.a0;
    k.x = b.x + (m.x - g.m0.x) / fr.w;
    k.y = b.y + (m.y - g.m0.y) / fr.h;
  }
  renderStage();
});
function pointerEnd(ev) {
  pointers.delete(ev.pointerId);
  if (lasso && pointers.size === 0) { endLasso(true); return; }
  if (gesture && (pointers.size === 0 || gesture.type === 'pinch')) {
    const changed = !!gesture.base;
    gesture = null;
    if (changed) afterStampChange();
  }
}
stage.addEventListener('pointerup', pointerEnd);
stage.addEventListener('pointercancel', pointerEnd);
const normPoint = (p) => ({ x: Math.max(0, Math.min(1, p.x / stage.width)), y: Math.max(0, Math.min(1, p.y / stage.height)) });

// ---------- 背景 ----------
function renderBgPanel() {
  $('bgOn').checked = S.bg.enabled;
  for (const b of document.querySelectorAll('.segbtn')) b.classList.toggle('on', b.dataset.mode === S.mode);
  $('bgFixed').hidden = S.mode !== 'fixed';
  $('bgPov').hidden = S.mode !== 'pov';
  $('bgStrength').value = String(S.bg.strength);
  $('bgStrengthVal').textContent = String(S.bg.strength);
  $('lassoInfo').textContent = lasso ? '映像の上で、指を離さずにぐるっと囲んでください。'
    : S.bg.polygon ? '範囲を設定済み（黄色の点線）。この外側が暗くなります。腕やスティックがはみ出しても自動で守ります。'
      : 'まだ範囲がありません。「範囲をなぞる」を押して、ドラムセットと自分がいる範囲をざっくり囲んでください。';
  $('btnLasso').textContent = lasso ? 'なぞるのをやめる' : (S.bg.polygon ? 'なぞり直す' : '範囲をなぞる');
  $('btnLassoClear').hidden = !S.bg.polygon || !!lasso;
  const d = S.bg.depth;
  $('depthStatus').textContent = S.bg.depthRunning ? `奥行きを解析中… ${S.bg.depthProgress || 0}%`
    : d && d.unavailable ? `奥行き推定は使えません（${d.reason}）。周辺減光だけで暗くします。`
      : d ? '奥行き解析済み：手前のドラムは明るいまま、奥の壁や床を暗くします。'
        : '奥行きはまだ解析していません（いまは周辺減光だけ）。';
  $('btnDepth').hidden = !!S.bg.depthRunning || !!d;
  const auto = Darkener.autoFactor(S.luma);
  $('bgAuto').textContent = S.luma == null ? '' : `元の明るさ ${Math.round(S.luma * 100)}% → 自動の強さ ${Math.round(auto * 100)}%` + (auto < 0.2 ? '（もともと暗めの動画なので、ほとんど暗くしません）' : '');
}
$('bgOn').onchange = (e) => {
  S.bg.enabled = e.target.checked;
  if (S.bg.enabled && S.mode === 'pov' && !S.bg.depth) startDepth();
  renderBgPanel(); renderStage();
};
for (const b of document.querySelectorAll('.segbtn')) {
  b.onclick = () => {
    setMode(b.dataset.mode);
    endLasso(false);
    if (S.mode === 'pov' && S.bg.enabled && !S.bg.depth) startDepth();
    renderBgPanel(); renderStage();
  };
}
$('bgStrength').oninput = (e) => { S.bg.strength = Number(e.target.value); $('bgStrengthVal').textContent = e.target.value; renderStage(); };
$('btnLasso').onclick = () => {
  if (lasso) { endLasso(false); return; }
  pause();
  lasso = [];
  $('lassoBanner').hidden = false;
  renderBgPanel(); renderStage();
};
$('btnLassoClear').onclick = () => { S.bg.polygon = null; S.darkener.setPolygon(null); renderBgPanel(); renderStage(); };
function endLasso(commit) {
  if (!lasso) return;
  if (commit && lasso.length >= 8) {
    S.bg.polygon = lasso;
    S.darkener.setPolygon(lasso);
  } else if (commit) {
    alert('範囲が小さすぎます。指を離さずに、ぐるっと大きく囲んでください。');
  }
  lasso = null;
  $('lassoBanner').hidden = true;
  renderBgPanel(); renderStage();
}

async function startDepth() {
  if (S.bg.depthRunning || S.bg.depth || !S.video) return;
  const v = S.video;
  const ctl = new AbortController();
  S.bg.depthProgress = 0;
  S.bg.depthRunning = (async () => {
    try {
      const d = await analyzeDepth(v, S.darkener.mw, S.darkener.mh, {
        signal: ctl.signal,
        onProgress: (p) => { S.bg.depthProgress = Math.round(p * 100); if (S.tab === 'bg') renderBgPanel(); },
      });
      if (S.video === v) S.bg.depth = d;
    } catch (e) {
      if (e.name !== 'AbortError') { console.warn(e); if (S.video === v) S.bg.depth = { unavailable: true, reason: e.message || 'エラー' }; }
    } finally {
      if (S.video === v) { S.bg.depthRunning = null; renderBgPanel(); renderStage(); }
    }
  })();
  S.bg.depthAbort = ctl;
  renderBgPanel();
}
$('btnDepth').onclick = startDepth;

// ---------- 頭出し ----------
async function startTrimDetection() {
  if (S.trim.status !== 'idle' || !S.video) return;
  const v = S.video;
  S.trim.status = 'running';
  renderTrimPanel();
  try {
    const r = await findFirstHit(v);
    if (S.video !== v) return;
    S.trim.hit = r.time;
    S.trim.status = 'done';
  } catch (e) {
    console.warn(e);
    if (S.video === v) { S.trim.status = 'error'; S.trim.error = e.message || String(e); }
  }
  renderTrimPanel(); renderTimeline();
}
function renderTrimPanel() {
  const tr = S.trim;
  $('trimOn').checked = tr.enabled;
  $('trimLead').value = String(tr.lead);
  $('trimLeadVal').textContent = `${tr.lead.toFixed(2)}秒`;
  let info;
  if (tr.status === 'running' || tr.status === 'idle') info = '音声から最初の一発を探しています…';
  else if (tr.status === 'error') info = `音声を解析できませんでした（${tr.error}）。「今の位置から開始」で手動で決められます。`;
  else if (tr.hit == null) info = '最初の一発が見つかりませんでした。「今の位置から開始」で手動で決められます。';
  else info = `最初の一発：${fmt(tr.hit)}`;
  if (tr.manual != null) info += `　／　手動で ${fmt(tr.manual)} から開始`;
  info += tr.enabled ? `　→ 書き出しは ${fmt(trimStart())} から` : '　→ 頭は切りません';
  $('trimInfo').textContent = info;
  $('trimLead').disabled = tr.manual != null;
}
$('trimOn').onchange = (e) => { S.trim.enabled = e.target.checked; renderTrimPanel(); renderTimeline(); };
$('trimLead').oninput = (e) => { S.trim.lead = Number(e.target.value); renderTrimPanel(); renderTimeline(); };
function nudgeTrim(delta) {
  const tr = S.trim;
  tr.enabled = true;
  if (tr.manual != null) tr.manual = Math.max(0, Math.min(dur() - 0.1, tr.manual + delta));
  else tr.lead = Math.max(0, Math.min(2, tr.lead - delta));
  renderTrimPanel(); renderTimeline();
}
$('trimEarlier').onclick = () => nudgeTrim(-0.05);
$('trimLater').onclick = () => nudgeTrim(0.05);
$('trimHere').onclick = () => { S.trim.manual = videoEl.currentTime; S.trim.enabled = true; renderTrimPanel(); renderTimeline(); };
$('trimAuto').onclick = () => { S.trim.manual = null; S.trim.lead = HIT.DEFAULT_LEAD; renderTrimPanel(); renderTimeline(); };
$('trimPlay').onclick = () => {
  pause();
  seekTo(trimStart());
  videoEl.addEventListener('seeked', () => { playStopAt = trimStart() + 4; play(); }, { once: true });
};

// ---------- 4. 書き出し ----------
$('btnToExport').onclick = async () => {
  pause();
  endLasso(false);
  if (!S.stamps.length && !confirm('スタンプがありません。このまま書き出しに進みますか？')) return;
  show('secExport', 4);
  $('expResult').hidden = true;
  $('expProgressWrap').hidden = true;
  $('btnExport').hidden = false;
  const wc = S.video.canDecode && await webCodecsAvailable();
  const notes = [];
  notes.push(wc
    ? (S.video.audioCodec === 'aac' ? '高速モード（WebCodecs）。音声は元のままコピーします。' : '高速モード（WebCodecs）。音声は高音質で再エンコードします。')
    : '互換モード（実時間で再生しながら録画）。動画の長さと同じだけ時間がかかります。画面を閉じないでください。');
  const ts = trimStart();
  if (ts > 0) notes.push(`頭出し：${fmt(ts)} から書き出します。`);
  if (S.bg.enabled && S.mode === 'fixed' && !S.bg.polygon) notes.push('背景：範囲をなぞっていないので暗くしません。');
  $('exportNote').textContent = notes.join(' ');
};
$('btnBackEdit').onclick = () => { enterEdit(); };
$('btnRestart').onclick = () => {
  if (!confirm('今の編集を破棄して最初に戻りますか？')) return;
  if (S.bg.depthAbort) S.bg.depthAbort.abort();
  closeVideo(S.video); S.video = null; S.stamps = []; S.selectedId = null;
  show('secHome', 1);
};
$('btnExport').onclick = async () => {
  $('btnExport').hidden = true;
  $('expProgressWrap').hidden = false;
  $('expBar').style.width = '0%';
  $('expText').textContent = '準備中…';
  S.abort = new AbortController();
  keepAwake(true);
  try {
    if (S.bg.enabled && S.mode === 'pov' && S.bg.depthRunning) {
      $('expText').textContent = '奥行きの解析が終わるのを待っています…';
      await S.bg.depthRunning;
    }
    if (S.darkener) await S.darkener.init();
    const t0 = performance.now();
    const r = await exportVideo(S.video, scene(), {
      start: trimStart(),
      signal: S.abort.signal,
      onProgress: (p) => {
        $('expBar').style.width = `${(p * 100).toFixed(1)}%`;
        const el = (performance.now() - t0) / 1000;
        $('expText').textContent = `${Math.round(p * 100)}%` + (p > 0.03 ? `　残り約 ${Math.ceil(el / p - el)} 秒` : '');
      },
    });
    S.result = r;
    $('resultVideo').src = URL.createObjectURL(r.blob);
    const audio = { copy: '音声：元のまま', transcode: '音声：再エンコード', none: '音声なし' }[r.audio] || '';
    $('resultInfo').textContent = `${(r.blob.size / 1e6).toFixed(1)} MB　${r.method === 'webcodecs' ? 'WebCodecs' : 'MediaRecorder'}　${audio}`;
    $('expProgressWrap').hidden = true;
    $('expResult').hidden = false;
  } catch (err) {
    if (err.name !== 'AbortError') { console.error(err); alert('書き出しに失敗しました：' + (err.message || err)); }
    $('expProgressWrap').hidden = true;
    $('btnExport').hidden = false;
  } finally {
    keepAwake(false);
    S.abort = null;
  }
};
$('btnCancelExport').onclick = () => S.abort && S.abort.abort();
function outName() {
  const d = tokyoDateString().replaceAll('-', '');
  const base = (S.video && S.video.file.name.replace(/\.[^.]+$/, '')) || 'video';
  return `${base}_${d}_drumovie`;
}
$('btnShare').onclick = async () => {
  if (!S.result) return;
  const r = await shareOrSave(S.result.blob, outName());
  if (r === 'saved') $('resultInfo').textContent += '　（共有できない環境のため保存しました）';
};
$('btnSave').onclick = () => {
  if (!S.result) return;
  const ext = S.result.blob.type.includes('webm') ? 'webm' : 'mp4';
  saveFile(new File([S.result.blob], `${outName()}.${ext}`, { type: S.result.blob.type }));
};

// ---------- 起動 ----------
fillCharSelect($('stChar'), false);
refreshToday();
show('secHome', 1);
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 登録失敗', e));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshToday(); });
