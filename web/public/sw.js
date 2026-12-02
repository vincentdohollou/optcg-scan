// Service worker : fait fonctionner l'appli hors ligne et évite de retélécharger
// le modèle et l'index à chaque ouverture.
//  - manifest.json et pages : réseau d'abord, cache si hors ligne
//  - fichiers versionnés (?v=...) : cache d'abord ; les anciennes versions sont supprimées
//  - images de cartes (TCGplayer) : laissées au cache HTTP du navigateur
// Il ajoute aussi les en-têtes COOP / COEP (credentialless) que GitHub Pages ne permet pas
// de configurer : la page devient "cross-origin isolated", ce qui autorise la reconnaissance
// à utiliser plusieurs cœurs (Chrome, Firefox). Sans effet gênant ailleurs.

const SHELL = 'opscan-shell-v1';
const DATA = 'opscan-data-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, DATA]);
      for (const k of await caches.keys()) if (!keep.has(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

/** Cache d'abord, et purge des autres versions du même fichier. */
async function cacheFirstVersioned(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    const path = new URL(req.url).pathname;
    for (const k of await cache.keys()) {
      const u = new URL(k.url);
      if (u.pathname === path && k.url !== req.url) await cache.delete(k);
    }
  }
  return res;
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const net = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || net;
}

function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function route(req, url) {
  const p = url.pathname;
  // Vérification de mise à jour par l'appli : toujours le réseau, sans rien mettre en cache
  if (url.searchParams.has('fresh')) return fetch(req, { cache: 'no-store' });
  if (p.endsWith('/data/manifest.json')) return networkFirst(req, DATA);
  if (url.searchParams.has('v')) return cacheFirstVersioned(req, DATA);
  if (req.mode === 'navigate') return networkFirst(req, SHELL);
  if (p.includes('/assets/')) return cacheFirst(req, SHELL);
  return staleWhileRevalidate(req, SHELL);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(route(req, url).then(isolate));
});
