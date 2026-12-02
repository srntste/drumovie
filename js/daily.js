// 日替わりキャラ（日本時間で判定）
import { CHAR_ORDER } from './characters.js';

export const BASE_DATE = '2026-12-02'; // この日がポルタ
export const RARE_RATE = 0.05;

export function tokyoDateString(d = new Date()) {
  // 'YYYY-MM-DD'
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function dayNumber(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

// 文字列ハッシュ → 32bit シード
function hash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function seededRandom(seedStr) {
  let a = hash(seedStr);
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 今日のキャラを決める。
 * @returns { date, char: id|'all', rare: bool, reason: 'cycle'|'random'|'special'|'manual' }
 */
export function todaysCharacter(settings, now = new Date()) {
  const date = tokyoDateString(now);
  const rare = seededRandom(date + ':rare')() < RARE_RATE;
  if (settings.todayOverride && settings.todayOverride.date === date) {
    return { date, char: settings.todayOverride.char, rare, reason: 'manual' };
  }
  const md = date.slice(5);
  const sp = (settings.specialDays || []).find((x) => x.date === date) || (settings.specialDays || []).find((x) => x.date === md);
  if (sp) return { date, char: sp.char, rare, reason: 'special', note: sp.note || '' };
  if (settings.dailyMode === 'random') {
    const i = Math.floor(seededRandom(date + ':char')() * CHAR_ORDER.length);
    return { date, char: CHAR_ORDER[i], rare, reason: 'random' };
  }
  const diff = dayNumber(date) - dayNumber(BASE_DATE);
  const i = ((diff % 6) + 6) % 6;
  return { date, char: CHAR_ORDER[i], rare, reason: 'cycle' };
}
