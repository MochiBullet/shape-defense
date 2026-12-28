// sw.js — shape-defense PWA Service Worker
// ローカルアセットは precache、Google Fonts は stale-while-revalidate
const CACHE_PREFIX = 'shape-defense-';
const CACHE = `${CACHE_PREFIX}v2`;
const FONT_CACHE = `${CACHE_PREFIX}fonts-v1`;

const ASSETS = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './js/audio.js',
  './js/config.js',
  './js/engine.js',
  './js/fx.js',
  './js/main.js',
  './js/meta.js',
  './js/stages.js',
  './js/towers.js',
  './js/ui.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // 必須資産を全件準備できた版だけが導入される(1件でも失敗すれば新版は入らない)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  // 全タブが閉じてからの切替(skipWaitingしない=プレイ中の版混在を防ぐ)。
  // 消すのはこのゲームの接頭辞を持つキャッシュだけ(同一オリジンの別PWAを守る)
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE && k !== FONT_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Google Fonts: stale-while-revalidate(オフライン起動対応)
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    e.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        const fetched = fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        });
        e.waitUntil(fetched.catch(() => {}));
        return hit || fetched.catch(() => hit);
      })
    );
    return;
  }

  if (url.origin !== location.origin) return;
  // スコープ外のパスには触らない(将来originルートに置かれても他アプリを汚染しない)
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;

  // 画面遷移はキャッシュ優先→無ければindex.html(オフライン起動)
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match(req).then((hit) => hit || caches.match('./index.html'))
    );
    return;
  }

  // 同一オリジンの静的アセット: cache-first、無ければ取得してキャッシュ
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
