import { CHARACTERS, CHAR_ORDER, RARE_PALETTES, drawCharacterCard } from './characters.js';
import { loadSettings, saveSettings } from './storage.js';
import { todaysCharacter, tokyoDateString } from './daily.js';
import { openVideo, closeVideo, estimateShootingMode } from './media.js';
import { analyzeVideo } from './detect.js';
import { buildTracks, buildIssues, coversAt } from './track.js';
import { drawOverlay } from './render.js';
import { exportVideo, shareOrSave, saveFile, webCodecsAvailable } from './export.js';

const $ = (id) => document.getElementById(id);

const S = {
  settings: loadSettings(),
  daily: null,
  video: null,
  mode: 'fixed',
  model: null,
  issues: [],
  edits: [],
  nextEditId: 1,
  opts: { hideSelf: true, hideReflections: true },
  selected: null,
  result: null,
  abort: null,
};

// ---------- 共通 ----------
function fmt(t) {
  if (!isFinite(t)) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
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
function scene() {
  return {
    model: S.model, edits: S.edits, opts: S.opts,
    daily: { char: S.daily.char, rare: S.daily.rare },
    logo: S.settings.logo,
    react: null, // 第2段階：音への反応
  };
}

// ---------- 今日のキャラ ----------
function charName(id) { return id === 'all' ? '全員集合' : CHARACTERS[id].name; }
function drawCard(canvas, id, rare) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (id === 'all') {
    const cell = canvas.width / 3;
    CHAR_ORDER.forEach((cid, i) => drawCharacterCard(ctx, cid, (i % 3) * cell, Math.floor(i / 3) * cell + cell * 0.5, cell, { rare }));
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
  if (d.rare && d.char !== 'all') $('todayRare').textContent = `レア：${RARE_PALETTES[d.char].label}`;
  else $('todayRare').textContent = 'レア色';
  drawCard($('todayCanvas'), d.char, d.rare);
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
function fillCharSelect(sel) {
  sel.innerHTML = '';
  for (const id of [...CHAR_ORDER, 'all']) {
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
    li.innerHTML = `<span>${label}：${charName(sp.char)}</span>`;
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'link-btn'; del.textContent = '削除';
    del.onclick = () => { S.settings.specialDays.splice(i, 1); persist(); renderSpecialList(); refreshToday(); };
    li.append(del);
    ul.append(li);
  });
}
$('btnSettings').onclick = () => {
  const s = S.settings;
  $('setDailyMode').value = s.dailyMode;
  $('setLogoOn').checked = s.logo.enabled;
  $('setLogoText').value = s.logo.text;
  $('setLogoPos').value = s.logo.position;
  fillCharSelect($('spChar'));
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
  refreshToday(); // 日付が変わっていた場合に備えて
  closeVideo(S.video);
  S.video = null; S.model = null; S.edits = []; S.issues = []; S.selected = null;
  show('secMode', 2);
  $('modeGuess').textContent = '動画を読み込んでいます…';
  $('btnAnalyze').disabled = true;
  try {
    S.video = await openVideo(file, videoEl);
  } catch (err) {
    alert(err.message || String(err));
    show('secHome', 1);
    return;
  }
  const v = S.video;
  $('videoInfo').textContent = `${file.name}　${v.width}×${v.height}　${fmt(v.duration)}　${Math.round(v.fps)}fps` + (v.canDecode ? '' : '（互換モード）');
  $('optPrecision').value = S.settings.precision;
  $('modeGuess').textContent = '揺れ具合を調べています…';
  setMode('fixed');
  try {
    const g = await estimateShootingMode(v);
    setMode(g.mode);
    $('modeGuess').textContent = `推測：${g.mode === 'fixed' ? '固定（揺れが少ない）' : 'POV（よく揺れている）'}。違っていたら選び直してください。`;
  } catch (err) {
    console.warn(err);
    $('modeGuess').textContent = '撮り方を推測できませんでした。選んでください。';
  }
  $('btnAnalyze').disabled = false;
};

function setMode(mode) {
  S.mode = mode;
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === mode;
  $('optHideSelf').checked = mode === 'fixed';
  $('optHideSelf').disabled = mode === 'pov';
  $('optHideSelf').closest('.row').classList.toggle('muted', mode === 'pov');
  $('optHideRefl').checked = true;
}
for (const r of document.querySelectorAll('input[name=mode]')) r.onchange = () => setMode(r.value);
$('btnBackHome').onclick = () => show('secHome', 1);

// ---------- 解析 ----------
$('btnAnalyze').onclick = async () => {
  S.settings.precision = $('optPrecision').value; persist();
  S.opts.hideSelf = $('optHideSelf').checked;
  S.opts.hideReflections = $('optHideRefl').checked;
  show('secAnalyze', 3);
  $('anaBar').style.width = '0%';
  $('anaText').textContent = '顔検出モデルを準備中…';
  S.abort = new AbortController();
  keepAwake(true);
  try {
    const analysis = await analyzeVideo(S.video, {
      precision: S.settings.precision,
      tiles: true, // 映り込みは常に探す（隠すかどうかは表示側で切り替え）
      signal: S.abort.signal,
      onProgress: (p, eta) => {
        $('anaBar').style.width = `${(p * 100).toFixed(1)}%`;
        $('anaText').textContent = `${Math.round(p * 100)}%` + (eta != null ? `　残り約 ${Math.ceil(eta)} 秒` : '');
      },
    });
    S.model = buildTracks(analysis, S.mode, S.video.duration);
    S.issues = buildIssues(S.model);
    S.edits = [];
    S.selected = null;
    enterEdit();
  } catch (err) {
    if (err.name !== 'AbortError') { console.error(err); alert('解析に失敗しました：' + (err.message || err)); }
    show('secMode', 2);
  } finally {
    keepAwake(false);
    S.abort = null;
  }
};
$('btnCancelAnalyze').onclick = () => S.abort && S.abort.abort();

// ---------- 3. 確認・修正 ----------
const stage = $('stage');
const sctx = stage.getContext('2d');
let stageCss = { w: 1, h: 1 };

function layoutStage() {
  if (!S.video) return;
  const wrapW = stage.parentElement.clientWidth || 360;
  const maxH = Math.max(240, window.innerHeight * 0.58);
  const ar = S.video.width / S.video.height;
  let h = maxH, w = h * ar;
  if (w > wrapW) { w = wrapW; h = w / ar; }
  stage.style.width = `${w}px`; stage.style.height = `${h}px`;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  stage.width = Math.round(w * dpr); stage.height = Math.round(h * dpr);
  stageCss = { w, h };
  renderStage();
}
window.addEventListener('resize', layoutStage);

function renderStage() {
  if (!S.video || $('secEdit').hidden) return;
  const W = stage.width, H = stage.height;
  sctx.fillStyle = '#000'; sctx.fillRect(0, 0, W, H);
  if (videoEl.readyState >= 2) sctx.drawImage(videoEl, 0, 0, W, H);
  const t = videoEl.currentTime;
  drawOverlay(sctx, { x: 0, y: 0, w: W, h: H }, t, scene(), { selected: S.selected });
  $('timeText').textContent = `${fmt(t)} / ${fmt(S.video.duration)}`;
  if (!seeking) $('seek').value = String(Math.round(t / S.video.duration * 1000));
}

let playing = false;
function loop() {
  if (!playing) return;
  renderStage();
  if (videoEl.requestVideoFrameCallback) videoEl.requestVideoFrameCallback(loop); else requestAnimationFrame(loop);
}
function play() {
  if (videoEl.ended) videoEl.currentTime = 0;
  videoEl.play().then(() => { playing = true; $('btnPlay').textContent = '一時停止'; loop(); }).catch((e) => console.warn(e));
}
function pause() {
  videoEl.pause(); playing = false; $('btnPlay').textContent = '再生'; renderStage();
}
videoEl.addEventListener('ended', () => { playing = false; $('btnPlay').textContent = '再生'; renderStage(); });
videoEl.addEventListener('seeked', renderStage);
function seekTo(t) {
  videoEl.currentTime = Math.max(0, Math.min(S.video.duration - 0.001, t));
}
$('btnPlay').onclick = () => (playing ? pause() : play());
const frameDur = () => 1 / (S.video ? S.video.fps : 30);
$('btnStepBack').onclick = () => { pause(); seekTo(videoEl.currentTime - frameDur()); };
$('btnStepFwd').onclick = () => { pause(); seekTo(videoEl.currentTime + frameDur()); };
$('btnMute').onclick = () => { videoEl.muted = !videoEl.muted; $('btnMute').textContent = videoEl.muted ? '消音' : '音あり'; };
let seeking = false;
$('seek').addEventListener('input', (e) => { seeking = true; pause(); seekTo(Number(e.target.value) / 1000 * S.video.duration); });
$('seek').addEventListener('change', () => { seeking = false; });

$('edHideSelf').onchange = (e) => { S.opts.hideSelf = e.target.checked; renderStage(); };
$('edHideRefl').onchange = (e) => { S.opts.hideReflections = e.target.checked; renderStage(); };

function enterEdit() {
  show('secEdit', 3);
  videoEl.muted = false;
  $('btnMute').textContent = '音あり';
  $('edHideSelf').checked = S.opts.hideSelf;
  $('edHideRefl').checked = S.opts.hideReflections;
  $('edHideSelf').parentElement.hidden = S.mode === 'pov';
  layoutStage();
  renderIssues();
  renderTimeline();
  renderSel();
  if (videoEl.currentTime !== 0) seekTo(0); else renderStage();
}

// ----- タイムライン -----
function renderTimeline() {
  const tl = $('timeline');
  tl.innerHTML = '';
  const D = S.video.duration || 1;
  const add = (cls, a, b) => {
    const s = document.createElement('span');
    s.className = cls;
    s.style.left = `${(a / D) * 100}%`;
    s.style.width = `${Math.max(0.3, ((b - a) / D) * 100)}%`;
    tl.append(s);
  };
  if (S.model) for (const tr of S.model.tracks) if (tr.enabled) add(tr.kind, tr.tStart, tr.tEnd);
  for (const e of S.edits) if (e.type !== 'adjust') add('fixed', e.start, e.end);
  for (const it of S.issues) if (!it.checked) add('issue', it.start, it.end);
}

// ----- 確認リスト -----
function renderIssues() {
  const ul = $('issueList');
  ul.innerHTML = '';
  const left = S.issues.filter((x) => !x.checked).length;
  $('issueCount').textContent = left ? `未確認 ${left}` : '確認済み';
  $('issueCount').className = 'badge' + (left ? '' : ' zero');
  if (!S.issues.length) {
    const li = document.createElement('li'); li.className = 'empty';
    li.textContent = S.model && S.model.tracks.length ? '怪しい区間はありませんでした' : '顔は見つかりませんでした（必要なら固定キャラや四角を追加）';
    ul.append(li);
    return;
  }
  for (const it of S.issues) {
    const tr = S.model.tracks[it.trackId];
    const li = document.createElement('li');
    li.className = it.checked ? 'checked' : '';
    const disabled = tr && !tr.enabled ? '（隠さない設定）' : '';
    li.innerHTML = `<span class="t">${fmt(it.start)}〜${fmt(it.end)}</span><span class="lb ${it.type === 'reflection' ? 'refl' : ''}">${it.label}${disabled}</span>`;
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = it.checked; cb.setAttribute('aria-label', '確認済み');
    cb.onclick = (e) => { e.stopPropagation(); it.checked = cb.checked; renderIssues(); renderTimeline(); };
    li.append(cb);
    li.onclick = () => {
      pause();
      seekTo(it.start + 0.001);
      S.selected = { kind: 'track', id: it.trackId };
      renderSel();
      stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    ul.append(li);
  }
}

// ----- 選択と手動修正 -----
function findEdit(id) { return S.edits.find((e) => e.id === id); }
function adjustAt(trackId, t) {
  return S.edits.find((e) => e.type === 'adjust' && e.trackId === trackId && t >= e.start && t <= e.end);
}
function ensureAdjust(trackId, t) {
  let e = adjustAt(trackId, t);
  if (e) return e;
  const tr = S.model.tracks[trackId];
  const it = S.issues.find((x) => x.trackId === trackId && t >= x.start - 0.05 && t <= x.end + 0.05);
  e = {
    id: S.nextEditId++, type: 'adjust', trackId,
    start: it ? it.start : Math.max(tr.tStart, t - 1),
    end: it ? it.end : Math.min(tr.tEnd, t + 1),
    dx: 0, dy: 0, ds: 1,
  };
  S.edits.push(e);
  return e;
}

function renderSel() {
  const p = $('selPanel');
  const sel = S.selected;
  if (!sel) { p.hidden = true; renderStage(); return; }
  p.hidden = false;
  const t = videoEl.currentTime;
  const isTrack = sel.kind === 'track';
  let e = null;
  if (isTrack) {
    const tr = S.model.tracks[sel.id];
    e = adjustAt(sel.id, t);
    $('selTitle').textContent = `${tr.kind === 'self' ? '本人の顔' : '映り込み'}（${fmt(tr.tStart)}〜${fmt(tr.tEnd)}）`;
    $('selRange').textContent = e ? `位置・大きさの修正：${fmt(e.start)}〜${fmt(e.end)}` : 'キャラをドラッグで移動、右下の青い四角で大きさを変更';
    $('selDisable').hidden = false;
    $('selDisable').textContent = tr.enabled ? 'この顔を隠さない' : 'この顔を隠す';
    $('selFix').hidden = false;
    $('selHelp').textContent = '「この範囲で固定」は今の位置・大きさのままキャラを2秒置きます（開始・終了は後で変更）。';
  } else {
    e = findEdit(sel.id);
    if (!e) { S.selected = null; p.hidden = true; return; }
    $('selTitle').textContent = e.type === 'fixchar' ? '固定キャラ' : '塗りつぶし四角';
    $('selRange').textContent = `表示：${fmt(e.start)}〜${fmt(e.end)}`;
    $('selDisable').hidden = true;
    $('selFix').hidden = true;
    $('selHelp').textContent = 'ドラッグで移動、右下の青い四角で大きさを変更。';
  }
  const hasEdit = !!e;
  $('selStart').disabled = $('selEnd').disabled = $('selToEnd').disabled = !hasEdit;
  $('selDelete').hidden = !hasEdit;
  $('selDelete').textContent = isTrack ? '修正を取り消す' : '削除';
  renderStage();
}
function selEdit() {
  const sel = S.selected;
  if (!sel) return null;
  return sel.kind === 'track' ? adjustAt(sel.id, videoEl.currentTime) || lastAdjust(sel.id) : findEdit(sel.id);
}
function lastAdjust(trackId) {
  const list = S.edits.filter((e) => e.type === 'adjust' && e.trackId === trackId);
  return list[list.length - 1] || null;
}
$('selClose').onclick = () => { S.selected = null; renderSel(); };
$('selStart').onclick = () => { const e = selEdit(); if (!e) return; const t = videoEl.currentTime; if (t < e.end) e.start = t; else { e.start = t; e.end = Math.min(S.video.duration, t + 1); } afterEdit(); };
$('selEnd').onclick = () => { const e = selEdit(); if (!e) return; const t = videoEl.currentTime; if (t > e.start) e.end = t; else { e.end = t; e.start = Math.max(0, t - 1); } afterEdit(); };
$('selToEnd').onclick = () => { const e = selEdit(); if (!e) return; e.end = S.video.duration; afterEdit(); };
$('selDelete').onclick = () => {
  const e = selEdit(); if (!e) return;
  S.edits = S.edits.filter((x) => x !== e);
  if (S.selected.kind === 'edit') S.selected = null;
  afterEdit();
};
$('selDisable').onclick = () => {
  const tr = S.model.tracks[S.selected.id];
  if (tr.enabled && !confirm('この顔を隠さないようにします。誤検出（顔ではないもの）のときだけ使ってください。')) return;
  tr.enabled = !tr.enabled;
  renderIssues();
  afterEdit();
};
$('selFix').onclick = () => {
  const t = videoEl.currentTime;
  const { covers } = coversAt(S.model, t, S.edits, { hideSelf: true, hideReflections: true });
  const c = covers.find((x) => x.trackId === S.selected.id);
  if (!c) { alert('この時刻にはこの顔の隠し範囲がありません。キャラが表示されている時刻で押してください。'); return; }
  const e = { id: S.nextEditId++, type: 'fixchar', start: t, end: Math.min(S.video.duration, t + 2), cx: c.cx, cy: c.cy, hw: c.hw * 1.1, hh: c.hh * 1.1 };
  S.edits.push(e);
  S.selected = { kind: 'edit', id: e.id };
  afterEdit();
};
function afterEdit() { renderSel(); renderTimeline(); renderStage(); }

$('btnAddFix').onclick = () => {
  pause();
  const t = videoEl.currentTime;
  const ar = S.video.width / S.video.height;
  const hw = 0.16;
  const e = { id: S.nextEditId++, type: 'fixchar', start: t, end: Math.min(S.video.duration, t + 2), cx: 0.5, cy: 0.3, hw, hh: hw * ar * 1.15 };
  S.edits.push(e);
  S.selected = { kind: 'edit', id: e.id };
  afterEdit();
};
$('btnAddRect').onclick = () => {
  pause();
  const t = videoEl.currentTime;
  const ar = S.video.width / S.video.height;
  const e = { id: S.nextEditId++, type: 'rect', start: t, end: Math.min(S.video.duration, t + 2), x: 0.35, y: 0.4, w: 0.3, h: 0.3 * ar, color: '#151515' };
  S.edits.push(e);
  S.selected = { kind: 'edit', id: e.id };
  afterEdit();
};

// ----- ステージ上の指操作 -----
let drag = null;
function toNorm(ev) {
  const r = stage.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height };
}
function boxOfSelection(t) {
  const sel = S.selected;
  if (!sel) return null;
  const { covers, rects } = coversAt(S.model, t, S.edits, { hideSelf: true, hideReflections: true });
  if (sel.kind === 'track') {
    const c = covers.find((x) => x.trackId === sel.id);
    return c ? { x: c.cx - c.hw, y: c.cy - c.hh, w: c.hw * 2, h: c.hh * 2, cx: c.cx, cy: c.cy } : null;
  }
  const c = covers.find((x) => x.editId === sel.id);
  if (c) return { x: c.cx - c.hw, y: c.cy - c.hh, w: c.hw * 2, h: c.hh * 2, cx: c.cx, cy: c.cy };
  const r = rects.find((x) => x.id === sel.id);
  if (r) return { x: r.x, y: r.y, w: r.w, h: r.h, cx: r.x + r.w / 2, cy: r.y + r.h / 2 };
  return null;
}
function hitTest(p, t) {
  const { covers, rects } = coversAt(S.model, t, S.edits, S.opts);
  for (let i = rects.length - 1; i >= 0; i--) {
    const r = rects[i];
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return { kind: 'edit', id: r.id };
  }
  for (let i = covers.length - 1; i >= 0; i--) {
    const c = covers[i];
    const dx = (p.x - c.cx) / (c.hw * 1.3), dy = (p.y - c.cy) / (c.hh * 1.3);
    if (dx * dx + dy * dy <= 1) return c.editId != null ? { kind: 'edit', id: c.editId } : { kind: 'track', id: c.trackId };
  }
  return null;
}
stage.addEventListener('pointerdown', (ev) => {
  if (!S.video) return;
  if (playing) pause();
  const t = videoEl.currentTime;
  const p = toNorm(ev);
  const ar = stageCss.w / stageCss.h;
  // 選択中の右下ハンドル
  const box = boxOfSelection(t);
  if (box) {
    const hx = box.x + box.w, hy = box.y + box.h;
    if (Math.abs(p.x - hx) < 0.05 && Math.abs(p.y - hy) < 0.05 * ar) {
      drag = startDrag('resize', p, t, box);
      stage.setPointerCapture(ev.pointerId);
      return;
    }
  }
  const hit = hitTest(p, t);
  if (hit) {
    S.selected = hit;
    drag = startDrag('move', p, t, boxOfSelection(t));
    stage.setPointerCapture(ev.pointerId);
  } else {
    S.selected = null;
  }
  renderSel();
});
function startDrag(type, p, t, box) {
  const sel = S.selected;
  const d = { type, p0: p, t, box, moved: false };
  if (sel.kind === 'edit') {
    const e = findEdit(sel.id);
    d.base = { ...e };
  } else {
    const e = adjustAt(sel.id, t);
    d.base = e ? { dx: e.dx, dy: e.dy, ds: e.ds } : { dx: 0, dy: 0, ds: 1 };
  }
  return d;
}
stage.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const p = toNorm(ev);
  const ddx = p.x - drag.p0.x, ddy = p.y - drag.p0.y;
  if (!drag.moved && Math.hypot(ddx, ddy) < 0.01) return;
  drag.moved = true;
  const sel = S.selected;
  if (sel.kind === 'track') {
    const e = ensureAdjust(sel.id, drag.t);
    if (drag.type === 'move') { e.dx = drag.base.dx + ddx; e.dy = drag.base.dy + ddy; }
    else if (drag.box) {
      const d0 = Math.hypot(drag.p0.x - drag.box.cx, drag.p0.y - drag.box.cy);
      const d1 = Math.hypot(p.x - drag.box.cx, p.y - drag.box.cy);
      e.ds = Math.max(0.7, Math.min(4, drag.base.ds * d1 / Math.max(1e-3, d0)));
    }
  } else {
    const e = findEdit(sel.id);
    if (!e) return;
    if (e.type === 'fixchar') {
      if (drag.type === 'move') { e.cx = drag.base.cx + ddx; e.cy = drag.base.cy + ddy; }
      else { e.hw = Math.max(0.03, drag.base.hw + ddx); e.hh = Math.max(0.02, drag.base.hh + ddy); }
    } else {
      if (drag.type === 'move') { e.x = drag.base.x + ddx; e.y = drag.base.y + ddy; }
      else { e.w = Math.max(0.02, drag.base.w + ddx); e.h = Math.max(0.02, drag.base.h + ddy); }
    }
  }
  renderStage();
});
const endDrag = () => { if (drag) { drag = null; afterEdit(); } };
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

// ---------- 4. 書き出し ----------
$('btnToExport').onclick = async () => {
  pause();
  const left = S.issues.filter((x) => !x.checked).length;
  if (left && !confirm(`未確認の区間が ${left} 件あります。このまま書き出しに進みますか？`)) return;
  show('secExport', 4);
  $('expResult').hidden = true;
  $('expProgressWrap').hidden = true;
  $('btnExport').hidden = false;
  const wc = S.video.canDecode && await webCodecsAvailable();
  $('exportNote').textContent = wc
    ? (S.video.audioCodec === 'aac' ? '高速モード（WebCodecs）。音声は元のままコピーします。' : '高速モード（WebCodecs）。音声は高音質で再エンコードします。')
    : '互換モード（実時間で再生しながら録画）。動画の長さと同じだけ時間がかかります。画面を閉じないでください。';
};
$('btnBackEdit').onclick = () => { enterEdit(); };
$('btnRestart').onclick = () => {
  if (!confirm('今の編集を破棄して最初に戻りますか？')) return;
  closeVideo(S.video); S.video = null; S.model = null; S.edits = []; S.issues = [];
  show('secHome', 1);
};
$('btnExport').onclick = async () => {
  $('btnExport').hidden = true;
  $('expProgressWrap').hidden = false;
  $('expBar').style.width = '0%';
  $('expText').textContent = '準備中…';
  S.abort = new AbortController();
  keepAwake(true);
  const t0 = performance.now();
  try {
    const r = await exportVideo(S.video, scene(), {
      start: 0,
      signal: S.abort.signal,
      onProgress: (p) => {
        $('expBar').style.width = `${(p * 100).toFixed(1)}%`;
        const el = (performance.now() - t0) / 1000;
        $('expText').textContent = `${Math.round(p * 100)}%` + (p > 0.03 ? `　残り約 ${Math.ceil(el / p - el)} 秒` : '');
      },
    });
    S.result = r;
    const url = URL.createObjectURL(r.blob);
    $('resultVideo').src = url;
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
  return `${base}_${d}_hidden`;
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
refreshToday();
show('secHome', 1);
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 登録失敗', e));
}
// 日付が変わったら今日のキャラを更新
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshToday(); });
