// Service worker do Ultra HD: guarda o app e a IA no aparelho depois da primeira
// visita (abre rápido e funciona offline). As fotos nunca passam por aqui.
const SHELL = 'uhd-shell-v1'
const ASSETS = 'uhd-assets-v1'
const MODEL = 'uhd-model-v1' // troque a versão se os arquivos de public/model mudarem
const KEEP = [SHELL, ASSETS, MODEL]
const BASE = new URL('./', self.location).pathname

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(['', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'].map((p) => BASE + p)))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('uhd-') && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return
  // O APK da Ponte vai direto para a rede (download grande e raro; não guarda).
  if (url.pathname.startsWith(BASE + 'ponte/')) return

  // Navegação: rede primeiro (pega atualizações), cache se offline.
  if (req.mode === 'navigate') {
    const isApp = url.pathname === BASE || url.pathname === BASE + 'index.html'
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && isApp) {
            const copy = res.clone()
            caches.open(SHELL).then((c) => c.put(BASE, copy))
          }
          return res
        })
        .catch(() => caches.match(BASE).then((r) => r || Response.error())),
    )
    return
  }

  // Arquivos com hash no nome (inclui o WASM da IA) e o modelo: cache primeiro.
  if (url.pathname.startsWith(BASE + 'assets/')) {
    event.respondWith(cacheFirst(ASSETS, req))
    return
  }
  if (url.pathname.startsWith(BASE + 'model/')) {
    event.respondWith(cacheFirst(MODEL, req))
    return
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(SHELL).then((c) => c.put(req, copy))
        }
        return res
      })
      .catch(() => caches.match(req).then((r) => r || Response.error())),
  )
})

async function cacheFirst(name, req) {
  const cached = await caches.match(req)
  if (cached) return cached
  const res = await fetch(req)
  if (res.ok) {
    const cache = await caches.open(name)
    cache.put(req, res.clone())
  }
  return res
}
