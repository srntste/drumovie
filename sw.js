// オフラインでも動くように、アプリ本体を端末にキャッシュする
// 奥行き推定（POV用、約42MB）は使ったときに保存する
const VERSION = 'drumovie-v2';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'manifest.webmanifest',
  'js/main.js', 'js/characters.js', 'js/daily.js', 'js/storage.js', 'js/media.js',
  'js/stamps.js', 'js/render.js', 'js/export.js', 'js/background.js', 'js/depth.js', 'js/audio.js',
  'vendor/mediabunny.mjs',
  'vendor/mediapipe/vision_bundle.mjs',
  'vendor/mediapipe/wasm/vision_wasm_internal.js',
  'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
  'models/selfie_segmenter.tflite',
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
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // 大きいファイル（ライブラリ・モデル）はキャッシュ優先。無ければ取ってきて保存
  const big = /\.(wasm|tflite|onnx|mjs|png)$/.test(url.pathname);
  if (big) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {}); }
      return res;
    })));
  } else {
    // 本体はネット優先（更新をすぐ反映）、だめならキャッシュ
    e.respondWith(
      fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {}); }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true })),
    );
  }
});
