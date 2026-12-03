// オフラインでも動くように、アプリ本体を端末にキャッシュする。
// 本体は更新をすぐ反映するためネット優先。フォントは大きく変わらないのでキャッシュ優先（初回に使ったときに保存）。
const VERSION = 'drumovie-v6';
const FONTS = 'drumovie-fonts'; // アプリを更新しても消さない
const ASSETS = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/main.js', 'js/storage.js', 'js/media.js', 'js/blur.js', 'js/songtext.js', 'js/render.js', 'js/export.js', 'js/audio.js',
  'vendor/mediabunny.mjs',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== FONTS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const isFont = url.pathname.includes('/fonts/');
  const net = () => fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(isFont ? FONTS : VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  });
  if (isFont) e.respondWith(caches.match(e.request).then((hit) => hit || net()));
  else e.respondWith(net().catch(() => caches.match(e.request, { ignoreSearch: true })));
});
