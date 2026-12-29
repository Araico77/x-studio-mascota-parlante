const CACHE_NAME = 'xstudio-mascota3d-v3.2.0';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/vendor/three.module.min.js',
  './assets/vendor/fflate.esm.js',
  './assets/vendor/webm-muxer.mjs',
  './assets/vendor/mp4-muxer.mjs',
  './src/styles/app.css',
  './src/main.js',
  './src/mascot3d/contourData.js',
  './src/mascot3d/mascotGeometry.js',
  './src/mascot3d/mascotRig.js',
  './src/mascot3d/stage3d.js',
  './src/audio/audioAnalyzer.js',
  './src/audio/visemeEngine.js',
  './src/audio/scriptAligner.js',
  './src/audio/whisperWorker.js',
  './src/audio/whisper.worker.js',
  './src/export/compositor.js',
  './src/export/pngZipExporter.js',
  './src/export/webcodecsExporter.js',
  './src/export/ffmpegExporter.js',
  './src/export/mediaRecorderFallback.js',
  './src/export/exportManager.js',
  './src/i18n/index.js',
  './src/i18n/es.js',
  './src/i18n/ca.js',
  './src/i18n/eu.js',
  './src/i18n/en.js',
  './src/ui/state.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Let external CDN models (Whisper / ffmpeg) stream normally

  const isImmutableVendor = url.pathname.includes('/assets/vendor/') || url.pathname.includes('/assets/icons/');
  if (isImmutableVendor) {
    // Cache-first for heavy vendored libraries & icons
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first with offline cache fallback for app HTML/CSS/JS so updates apply immediately
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
