// オフラインでも動くように、アプリ本体とモデルを端末にキャッシュする
const VERSION = 'drumovie-v1';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'manifest.webmanifest',
  'js/main.js', 'js/characters.js', 'js/daily.js', 'js/storage.js', 'js/media.js',
  'js/detect.js', 'js/track.js', 'js/render.js', 'js/export.js',
  'vendor/mediabunny.mjs',
  'vendor/mediapipe/vision_bundle.mjs',
  'vendor/mediapipe/wasm/vision_wasm_internal.js',
  'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
  'models/face_landmarker.task',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // 本体はネット優先（更新をすぐ反映）、だめならキャッシュ。大きいファイルはキャッシュ優先。
  const big = /\.(wasm|task|mjs|png)$/.test(new URL(req.url).pathname);
  if (big) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
  } else {
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true })),
    );
  }
});
