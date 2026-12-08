/*
 * Service worker d'isolation cross-origin.
 *
 * Blender utilise des threads WebAssembly (SharedArrayBuffer), que les navigateurs
 * n'autorisent que si la page est « cross-origin isolated », c'est-à-dire servie avec
 *   Cross-Origin-Opener-Policy: same-origin
 *   Cross-Origin-Embedder-Policy: require-corp
 * GitHub Pages (et beaucoup d'hébergeurs statiques) ne permettent pas d'ajouter ces
 * en-têtes : ce service worker les ajoute lui-même à chaque réponse.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Requête de cache pure vers une autre origine : le navigateur l'interdit hors same-origin.
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

  event.respondWith(
    fetch(req).then((res) => {
      if (res.status === 0) return res; // réponse opaque : on ne peut pas la modifier
      const headers = new Headers(res.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }),
  );
});
