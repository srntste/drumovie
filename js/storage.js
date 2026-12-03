// 設定は端末内（localStorage）に保存。読み書きは必ず try/catch。
import { SONG } from './songtext.js';

const KEY = 'drumovie.settings.v2';

export function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* 初期値で動く */ }
  return {
    strength: s.strength || 1,
    style: { ...SONG.DEFAULT_STYLE, ...s.style },        // 曲名の見た目（位置・大きさ・色）
    templates: Array.isArray(s.templates) ? s.templates : [], // [{ name, style }]
  };
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 保存できなくても動く */ }
}
