// Offline support, same pattern as Ledger: newest copy from GitHub first, saved copy if the network is slow or gone.
const C = 'biz-v11';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const WAIT = 3000;
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('biz-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;   // Google sign-in and the script are never cached
  const nav = r.mode === 'navigate';
  let saving = Promise.resolve();
  const net = fetch(r, { cache: 'no-cache' }).then(res => { if (res.ok) { const cp = res.clone(); saving = caches.open(C).then(c => c.put(r, cp)); } return res; });
  e.waitUntil(net.then(() => saving, () => {}));
  const saved = () => caches.match(r, nav ? { ignoreSearch: true } : undefined).then(m => m || (nav ? caches.match('./index.html') : undefined));
  e.respondWith(new Promise(done => {
    let sent = false; const send = x => { if (!sent) { sent = true; done(x); } };
    const t = setTimeout(() => saved().then(m => { if (m) send(m); }), WAIT);
    net.then(res => { clearTimeout(t); send(res); }, () => { clearTimeout(t); saved().then(m => send(m || Response.error())); });
  }));
});
