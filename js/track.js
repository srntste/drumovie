// 検出結果 → 顔ごとの追跡トラック。見失い対策（補間・固定・前後の余裕）と平滑化。
// 方針：素顔を1フレームでも出さない。迷ったら広く・長く隠す。

export const TRACK = {
  FILL_W: 1.5,          // 塗りつぶし楕円の幅（顔の外枠比）。仕様の目安1.4倍より少し広め（楕円なので）
  FILL_H: 1.6,          // 同 高さ（仕様の目安1.5倍）
  LIFT: 0.06,           // 中心を上へずらす量（髪までかかるように）
  LINK_GAP: 2.5,        // この秒数以内の再検出は同じ顔とみなす
  SHORT_GAP: 0.5,       // これ以下の途切れは前後から補間
  PRE_ROLL: 0.35,       // 最初に検出される前から隠す秒数（入ってくる途中の顔対策）
  POST_ROLL: 0.35,      // 画面の端から出ていったあとも隠す秒数
  LOST_HOLD: 2.0,       // 画面の中で見失ったときに直前位置で固定する秒数
  EXPAND_INTERP: 1.15,  // 補間中の拡大率
  EXPAND_HOLD: 1.35,    // 固定中の拡大率
  EXPAND_PRE: 1.25,     // 前後の余裕の拡大率
  EDGE: 0.05,           // 画面端とみなす距離
  SELF_MIN_H: 0.07,     // 本人の顔とみなす最小の高さ（フレーム高さ比）
  SMOOTH_POS: 1.5,      // 位置の平滑化（フレーム, ガウスσ）
  SMOOTH_POSE: 3,       // 向きの平滑化
  ALL_SWITCH_SEC: 2,    // 全員集合のときキャラが入れ替わる間隔
};

function coverFromDet(d) {
  return {
    cx: d.x + d.w / 2,
    cy: d.y + d.h / 2 - d.h * TRACK.LIFT,
    hw: d.w * TRACK.FILL_W / 2,
    hh: d.h * TRACK.FILL_H / 2,
    roll: d.roll, yaw: d.yaw, pitch: d.pitch, blink: d.blink, jaw: d.jaw,
  };
}

function gaussSmooth(arr, sigma, key) {
  if (sigma <= 0 || arr.length < 3) return arr.map((a) => a[key]);
  const R = Math.ceil(sigma * 2.5);
  const w = [];
  for (let k = -R; k <= R; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0, ws = 0;
    for (let k = -R; k <= R; k++) {
      const j = i + k;
      if (j < 0 || j >= arr.length || !arr[j]) continue;
      s += arr[j][key] * w[k + R]; ws += w[k + R];
    }
    out[i] = s / ws;
  }
  return out;
}

const lerp = (a, b, u) => a + (b - a) * u;

/**
 * @param analysis { frames: [{t, dets}], width, height }
 * @param mode 'fixed' | 'pov'
 */
export function buildTracks(analysis, mode, duration) {
  const frames = analysis.frames;
  const times = frames.map((f) => f.t);
  const aspect = analysis.width / analysis.height;
  const N = frames.length;

  // 1) 対応付け
  const tracks = [];
  for (let i = 0; i < N; i++) {
    const dets = frames[i].dets.slice();
    const t = times[i];
    const alive = tracks.filter((tr) => t - times[tr.obs[tr.obs.length - 1].i] <= TRACK.LINK_GAP);
    const pairs = [];
    for (const tr of alive) {
      const last = tr.obs[tr.obs.length - 1].d;
      const lcx = (last.x + last.w / 2) * aspect, lcy = last.y + last.h / 2;
      const lsize = Math.max(last.w * aspect, last.h);
      dets.forEach((d, di) => {
        const cx = (d.x + d.w / 2) * aspect, cy = d.y + d.h / 2;
        const size = Math.max(d.w * aspect, d.h);
        const dist = Math.hypot(cx - lcx, cy - lcy);
        const ratio = size / lsize;
        const gapSec = t - times[tr.obs[tr.obs.length - 1].i];
        const reach = lsize * (0.8 + gapSec * 1.0);
        if (dist < reach && ratio > 0.45 && ratio < 2.2) pairs.push({ tr, di, dist });
      });
    }
    pairs.sort((a, b) => a.dist - b.dist);
    const usedT = new Set(), usedD = new Set();
    for (const p of pairs) {
      if (usedT.has(p.tr) || usedD.has(p.di)) continue;
      usedT.add(p.tr); usedD.add(p.di);
      p.tr.obs.push({ i, d: dets[p.di] });
    }
    dets.forEach((d, di) => {
      if (!usedD.has(di)) tracks.push({ id: tracks.length, obs: [{ i, d }] });
    });
  }

  // 2) トラックごとに各フレームの隠し範囲を作る
  const out = [];
  for (const tr of tracks) {
    const obs = tr.obs;
    const firstI = obs[0].i, lastI = obs[obs.length - 1].i;
    const tFirst = times[firstI], tLast = times[lastI];
    const lastD = obs[obs.length - 1].d;
    const atEdge = lastD.x < TRACK.EDGE || lastD.y < TRACK.EDGE || lastD.x + lastD.w > 1 - TRACK.EDGE || lastD.y + lastD.h > 1 - TRACK.EDGE;
    const firstD = obs[0].d;
    const enteredFromEdge = firstD.x < TRACK.EDGE || firstD.y < TRACK.EDGE || firstD.x + firstD.w > 1 - TRACK.EDGE || firstD.y + firstD.h > 1 - TRACK.EDGE;
    const tail = atEdge ? TRACK.POST_ROLL : TRACK.LOST_HOLD;

    let i0 = firstI; while (i0 > 0 && tFirst - times[i0 - 1] <= TRACK.PRE_ROLL) i0--;
    let i1 = lastI; while (i1 < N - 1 && times[i1 + 1] - tLast <= tail) i1++;
    const len = i1 - i0 + 1;
    const st = new Array(len).fill(null);

    // 観測
    for (const o of obs) st[o.i - i0] = { ...coverFromDet(o.d), state: 'obs', raw: coverFromDet(o.d) };
    // 途切れ
    for (let k = 0; k + 1 < obs.length; k++) {
      const a = obs[k], b = obs[k + 1];
      if (b.i - a.i <= 1) continue;
      const ca = coverFromDet(a.d), cb = coverFromDet(b.d);
      const dt = times[b.i] - times[a.i];
      for (let j = a.i + 1; j < b.i; j++) {
        if (dt <= TRACK.SHORT_GAP) {
          const u = (times[j] - times[a.i]) / dt;
          const dx = Math.abs(cb.cx - ca.cx), dy = Math.abs(cb.cy - ca.cy);
          st[j - i0] = {
            cx: lerp(ca.cx, cb.cx, u), cy: lerp(ca.cy, cb.cy, u),
            hw: lerp(ca.hw, cb.hw, u) * TRACK.EXPAND_INTERP + dx * 0.5,
            hh: lerp(ca.hh, cb.hh, u) * TRACK.EXPAND_INTERP + dy * 0.5,
            roll: lerp(ca.roll, cb.roll, u), yaw: lerp(ca.yaw, cb.yaw, u), pitch: lerp(ca.pitch, cb.pitch, u),
            blink: 0, jaw: lerp(ca.jaw, cb.jaw, u), state: 'interp',
          };
        } else {
          // 長く外れた：直前の位置で広げて固定。再検出直前は再検出位置も含める
          let c = { ...ca, hw: ca.hw * TRACK.EXPAND_HOLD, hh: ca.hh * TRACK.EXPAND_HOLD, blink: 0 };
          if (times[b.i] - times[j] <= TRACK.PRE_ROLL) c = unionCover(c, { ...cb, hw: cb.hw * TRACK.EXPAND_PRE, hh: cb.hh * TRACK.EXPAND_PRE });
          st[j - i0] = { ...c, state: 'hold' };
        }
      }
    }
    // 前後の余裕
    const c0 = coverFromDet(firstD);
    for (let j = i0; j < firstI; j++) st[j - i0] = { ...c0, hw: c0.hw * TRACK.EXPAND_PRE, hh: c0.hh * TRACK.EXPAND_PRE, blink: 0, state: 'pre' };
    const c1 = coverFromDet(lastD);
    const ex = atEdge ? TRACK.EXPAND_PRE : TRACK.EXPAND_HOLD;
    for (let j = lastI + 1; j <= i1; j++) st[j - i0] = { ...c1, hw: c1.hw * ex, hh: c1.hh * ex, blink: 0, state: atEdge ? 'post' : 'lost' };

    // 3) 平滑化（観測・補間区間）→ 元の範囲を必ず含むように広げる
    const sm = {};
    for (const key of ['cx', 'cy', 'hw', 'hh']) sm[key] = gaussSmooth(st, TRACK.SMOOTH_POS, key);
    for (const key of ['roll', 'yaw', 'pitch']) sm[key] = gaussSmooth(st, TRACK.SMOOTH_POSE, key);
    sm.jaw = gaussSmooth(st, 1, 'jaw');
    for (let j = 0; j < len; j++) {
      const s = st[j];
      if (s.state !== 'obs' && s.state !== 'interp') continue;
      const cx = sm.cx[j], cy = sm.cy[j];
      s.hw = Math.max(sm.hw[j], s.hw, Math.abs(s.cx - cx) + s.hw);
      s.hh = Math.max(sm.hh[j], s.hh, Math.abs(s.cy - cy) + s.hh);
      s.cx = cx; s.cy = cy;
      s.roll = sm.roll[j]; s.yaw = sm.yaw[j]; s.pitch = sm.pitch[j]; s.jaw = sm.jaw[j];
    }

    // 4) 種類
    const hs = obs.map((o) => o.d.h).sort((a, b) => a - b);
    const medH = hs[Math.floor(hs.length / 2)];
    const kind = mode === 'pov' ? 'reflection' : (medH >= TRACK.SELF_MIN_H ? 'self' : 'reflection');

    out.push({ id: out.length, kind, enabled: true, i0, i1, st, obsCount: obs.length, enteredFromEdge, atEdge, tStart: times[i0], tEnd: times[i1] });
  }

  // 「本人」トラックに通し番号（全員集合でのキャラ割り当て用）
  out.forEach((tr, n) => { tr.ordinal = n; });
  return { tracks: out, times, aspect, duration };
}

function unionCover(a, b) {
  const x0 = Math.min(a.cx - a.hw, b.cx - b.hw), x1 = Math.max(a.cx + a.hw, b.cx + b.hw);
  const y0 = Math.min(a.cy - a.hh, b.cy - b.hh), y1 = Math.max(a.cy + a.hh, b.cy + b.hh);
  return { ...a, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hw: (x1 - x0) / 2, hh: (y1 - y0) / 2 };
}

/** 書き出し前の確認一覧 */
export function buildIssues(model) {
  const { tracks, times } = model;
  const issues = [];
  for (const tr of tracks) {
    if (tr.kind === 'reflection') {
      issues.push({ type: 'reflection', label: '映り込み', start: tr.tStart, end: tr.tEnd, trackId: tr.id });
    } else if (tr.enteredFromEdge) {
      issues.push({ type: 'enter', label: '顔が画面に入ってきた', start: tr.tStart, end: Math.min(tr.tEnd, tr.tStart + 1), trackId: tr.id });
    }
    // 途切れ・見失い区間
    let runStart = -1, runType = null;
    const flush = (endJ) => {
      if (runStart < 0) return;
      const s = times[tr.i0 + runStart], e = times[tr.i0 + endJ];
      if (runType === 'hold') issues.push({ type: 'hold', label: '検出が途切れた区間', start: s, end: e, trackId: tr.id });
      if (runType === 'lost') issues.push({ type: 'lost', label: '見失った（直前の位置で固定）', start: s, end: e, trackId: tr.id });
      runStart = -1; runType = null;
    };
    for (let j = 0; j < tr.st.length; j++) {
      const s = tr.st[j].state;
      const flag = s === 'hold' || s === 'lost' ? s : null;
      if (flag !== runType) { flush(j - 1); if (flag) { runStart = j; runType = flag; } }
    }
    flush(tr.st.length - 1);
    // 急な動き
    let prev = null;
    for (let j = 0; j < tr.st.length; j++) {
      const s = tr.st[j];
      if (s.state !== 'obs') continue;
      if (prev) {
        const dist = Math.hypot(s.cx - prev.cx, s.cy - prev.cy);
        if (dist > Math.max(s.hh, prev.hh) * 0.8) {
          issues.push({ type: 'jump', label: '急に大きく動いた', start: Math.max(0, times[tr.i0 + j] - 0.2), end: times[tr.i0 + j] + 0.2, trackId: tr.id });
        }
      }
      prev = s;
    }
  }
  issues.sort((a, b) => a.start - b.start);
  // 近い同種をまとめる
  const merged = [];
  for (const it of issues) {
    const m = merged.find((x) => x.type === it.type && x.trackId === it.trackId && it.start <= x.end + 0.3);
    if (m) m.end = Math.max(m.end, it.end); else merged.push({ ...it, checked: false });
  }
  merged.forEach((m, i) => { m.id = i; });
  return merged;
}

function findIndex(times, t) {
  let lo = 0, hi = times.length - 1;
  if (hi < 0 || t < times[0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function stateAt(tr, i) {
  if (i < tr.i0 || i > tr.i1) return null;
  return tr.st[i - tr.i0];
}

/**
 * 時刻 t で隠す範囲の一覧。
 * 解析フレームの間の時刻では前後両方を含む範囲にする（安全側）。
 */
export function coversAt(model, t, edits, opts) {
  const covers = [];
  if (model) {
    const { tracks, times } = model;
    const i = findIndex(times, t);
    for (const tr of tracks) {
      if (!tr.enabled) continue;
      if (tr.kind === 'self' && !opts.hideSelf) continue;
      if (tr.kind === 'reflection' && !opts.hideReflections) continue;
      const a = i >= 0 ? stateAt(tr, i) : null;
      const b = stateAt(tr, i + 1);
      let c = null;
      if (a && b && t > times[i]) {
        const u = Math.min(1, (t - times[i]) / Math.max(1e-6, times[i + 1] - times[i]));
        const dx = Math.abs(b.cx - a.cx), dy = Math.abs(b.cy - a.cy);
        c = {
          cx: lerp(a.cx, b.cx, u), cy: lerp(a.cy, b.cy, u),
          hw: Math.max(a.hw, b.hw) + dx / 2, hh: Math.max(a.hh, b.hh) + dy / 2,
          roll: lerp(a.roll, b.roll, u), yaw: lerp(a.yaw, b.yaw, u), pitch: lerp(a.pitch, b.pitch, u),
          blink: u < 0.5 ? a.blink : b.blink, jaw: lerp(a.jaw, b.jaw, u), state: a.state,
        };
      } else if (a) c = { ...a };
      else if (b && i >= 0 && times[i + 1] - t < 0.05) c = { ...b };
      else if (b && i < 0) c = { ...b };
      if (!c) continue;
      // 手動の位置・大きさ修正
      for (const e of edits) {
        if (e.type !== 'adjust' || e.trackId !== tr.id || t < e.start || t > e.end) continue;
        c.cx += e.dx; c.cy += e.dy; c.hw *= e.ds; c.hh *= e.ds;
      }
      c.trackId = tr.id; c.ordinal = tr.ordinal; c.kind = tr.kind;
      covers.push(c);
    }
  }
  const rects = [];
  for (const e of edits) {
    if (t < e.start || t > e.end) continue;
    if (e.type === 'fixchar') covers.push({ cx: e.cx, cy: e.cy, hw: e.hw, hh: e.hh, roll: 0, yaw: 0, pitch: 0, blink: 0, jaw: 0, editId: e.id, ordinal: 100 + e.id, kind: 'fixed' });
    if (e.type === 'rect') rects.push(e);
  }
  return { covers, rects };
}
