// 端末内（localStorage）保存。読み書きは必ず try/catch。
const KEY = 'drumovie.settings.v1';

export const DEFAULT_SETTINGS = {
  dailyMode: 'cycle',        // 'cycle'（6日で一周）| 'random'（日付シード）
  specialDays: [],           // [{ date: 'MM-DD' または 'YYYY-MM-DD', char: 'porta'|...|'all', note: '' }]
  todayOverride: null,       // { date: 'YYYY-MM-DD', char: 'porta'|...|'all' }
  logo: { enabled: false, text: '', position: 'br' }, // 'tl' | 'tr' | 'bl' | 'br'
  precision: 'standard',     // 'standard' | 'high'
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const s = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      ...s,
      logo: { ...DEFAULT_SETTINGS.logo, ...(s.logo || {}) },
      specialDays: Array.isArray(s.specialDays) ? s.specialDays : [],
    };
  } catch (e) {
    console.warn('設定の読み込みに失敗', e);
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch (e) {
    console.warn('設定の保存に失敗', e);
    return false;
  }
}
