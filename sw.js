// Service Worker: Offline-Start, Bild-Cache und Hintergrund-Prüfung auf neue Folgen
const SHELL = 'at-shell-v2', IMGS = 'at-img-v1';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname.endsWith('anilist.co') && /\.(jpe?g|png|webp)$/i.test(u.pathname)) {
    // Vorschaubilder: aus dem Cache, sonst laden und merken
    e.respondWith(caches.open(IMGS).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; })));
  } else if (u.origin === location.origin) {
    // App selbst: online immer die neueste Version, offline aus dem Cache
    e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(SHELL).then(c => c.put(e.request, cp)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
  }
});

self.addEventListener('periodicsync', e => { if (e.tag === 'check-episodes') e.waitUntil(check()); });

async function check(){
  const c = await caches.open('at-state');
  const r = await c.match('state.json'); if (!r) return;
  const st = await r.json();
  if (!st.notify || !st.items.length) return;
  const ids = [...new Set(st.items.flatMap(i => i.ids))].slice(0, 50);
  const q = `query($ids:[Int]){Page(perPage:50){media(id_in:$ids,type:ANIME){id episodes status nextAiringEpisode{episode}}}}`;
  const res = await fetch('https://graphql.anilist.co', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({query:q, variables:{ids}})});
  const aired = {};
  for (const m of (await res.json()).data.Page.media)
    aired[m.id] = m.nextAiringEpisode ? m.nextAiringEpisode.episode - 1 : (m.status === 'NOT_YET_RELEASED' ? 0 : (m.episodes || 0));
  for (const it of st.items) {
    if (!it.ids.every(id => id in aired)) continue;
    const total = it.ids.reduce((a, id) => a + aired[id], 0);
    if (total > it.lastAired) {
      await self.registration.showNotification(it.title, {body:'Eine neue Folge ist erschienen', icon:'icon-192.png', badge:'icon-192.png', tag:'ep-' + it.key + '-' + total});
      it.lastAired = total;
    }
  }
  await c.put('state.json', new Response(JSON.stringify(st)));
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window'}).then(cs => {
    if (cs.length) { cs[0].focus(); cs[0].postMessage('refresh'); } else self.clients.openWindow('./');
  }));
});
