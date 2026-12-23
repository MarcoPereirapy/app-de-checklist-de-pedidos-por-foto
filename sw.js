// Guarda o app no aparelho. Ao mudar qualquer arquivo do app, aumente a versão.
const CACHE = 'app-v1';
const APP = ['./', 'index.html', 'app.js', 'leitor.js', 'fonte.woff2', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png',
  'leitor/worker.js', 'leitor/ort.wasm.min.js', 'leitor/ort-wasm-simd-threaded.mjs'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(APP.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('app-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
