// 업무 일보 앱 서비스 워커: 화면 파일만 보관해 빨리 열고, 데이터(Supabase)는 항상 인터넷에서 받는다.
const CACHE = 'suseong-work-v2';
const SHELL = ['./', './index.html', './app.css', './app.js', './sb.js', './erp.css', './erp.js', './menu.js', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  '/favicon.svg', '/apple-touch-icon.png', '/fonts/Pretendard-Regular.subset.woff2', '/fonts/Pretendard-SemiBold.subset.woff2', '/fonts/Pretendard-Bold.subset.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // Supabase 요청은 건드리지 않음
  // 새 버전이 바로 보이도록: 인터넷 먼저, 끊겼을 때만 보관본
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
