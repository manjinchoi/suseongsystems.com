/* 자동화 설계 계산기: 오프라인 사본
   - 화면 파일(HTML·CSS·JS)은 인터넷이 되면 늘 새로 받고, 끊기면 저장해 둔 사본을 씁니다.
   - 글꼴·아이콘은 저장해 둔 사본을 먼저 씁니다. 글꼴·아이콘을 바꾸면 CACHE 이름의 숫자를 올립니다.
   - 같은 사이트 파일만 다루고, 다른 앱의 저장소(calc- 로 시작하지 않는 것)는 건드리지 않습니다. */
const CACHE = 'calc-v1';
// 이 폴더의 파일: 하나라도 못 받으면 설치를 다음 방문으로 미룬다
const FILES = [
  './', 'index.html', 'calc.css', 'calc.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  'fonts/barlow-semi-condensed-latin-500-normal.woff2', 'fonts/barlow-semi-condensed-latin-600-normal.woff2',
];
// 홈페이지 공용 파일(한글 글꼴·아이콘): 이름이 바뀌어 못 받아도 계산기 오프라인 사본은 만든다
const SHARED = [
  '/fonts/Pretendard-Regular.subset.woff2', '/fonts/Pretendard-SemiBold.subset.woff2', '/fonts/Pretendard-Bold.subset.woff2',
  '/favicon.svg',
];
const STATIC = /\.(woff2|png|svg)$/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES).then(() => Promise.all(SHARED.map((u) => c.add(u).catch(() => {})))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('calc-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function fromNet(req) {
  return fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  });
}

function fromCache(req) {
  return caches.match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('./') : undefined))
    .then((hit) => hit || Response.error());
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (STATIC.test(new URL(req.url).pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fromNet(req)));
  } else {
    e.respondWith(fromNet(req).catch(() => fromCache(req)));
  }
});
