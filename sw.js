// Guarda os arquivos do app para abrir rápido. Sempre tenta a versão nova primeiro (sem usar cache do navegador).
// IMPORTANTE: troque o nome do CACHE a cada versão publicada; é isso que faz o aviso de "Nova versão" aparecer.
const CACHE = 'giro-v0.6.1';
const ARQUIVOS = ['./', 'index.html', 'styles.css', 'app.js', 'importar.js', 'config.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/apple-touch-icon-v2.png', 'fonts/jost-latin.woff2', 'fonts/jost-latin-ext.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
// apaga só as versões antigas deste app: os outros apps da família guardam os arquivos deles no mesmo endereço
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.indexOf('giro-') === 0 && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // banco de dados: sempre direto
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((r) => { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request))
  );
});
