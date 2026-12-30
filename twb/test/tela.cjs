// Base dos testes de tela: abre a interface no Chromium, em quatro tamanhos, com o lado nativo simulado.
const { chromium } = require('playwright')
const http = require('http')
const fs = require('fs')
const path = require('path')
const assert = require('assert')

const root = path.join(__dirname, '../assets/ui')
const out = process.argv[2]
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', ttf: 'font/ttf' }

/** Cenas cinza com um desvio de cor conhecido (em mired e casas), para as contas com imagem. */
function desenho(url) {
  const m = /^\/(vivo|escolhida\/\w+|camera\/30\d\d)/.exec(url)
  if (!m) return null
  const [w, h] = m[1] === 'escolhida/clima' ? [540, 1170] : m[1] === 'vivo' || m[1] === 'escolhida/fantasma' ? [640, 360] : [160, 120]
  const [mired, gm] = { 'escolhida/clima': [-60, 1.5], 'camera/3005': [0, 4], 'camera/3004': [4, 0.5] }[m[1]] || [0, 0]
  const cor = (v) => `rgb(${[v * Math.exp(-0.0045 * mired / 2), v * Math.exp(0.028 * gm), v * Math.exp(0.0045 * mired / 2)].map((x) => Math.round(Math.min(255, x))).join(' ')})`
  const fundo = m[1] === 'escolhida/fantasma' ? 60 : 150
  const x = m[1] === 'escolhida/fantasma' ? 0.42 : 0.5
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${cor(fundo)}"/>` +
    `<rect y="70%" width="100%" height="30%" fill="${cor(90)}"/><circle cx="${x * w}" cy="${h * 0.42}" r="${Math.min(w, h) * 0.2}" fill="${cor(205)}"/>` +
    `<path d="M${x * w - w * 0.16} ${h} q${w * 0.16} ${-h * 0.6} ${w * 0.32} 0z" fill="${cor(60)}"/>` +
    // a legenda e os botões de um Reels, que não podem entrar na conta
    (m[1] === 'escolhida/clima' ? `<rect y="${h * 0.8}" width="${w}" height="${h * 0.2}" fill="#0a4bff"/><rect x="${w * 0.88}" width="${w * 0.12}" height="${h}" fill="#ff2050"/>` : '') +
    '</svg>'
  )
}

/** Roda na página, no lugar do objeto que o MainActivity injeta. */
function nativo() {
  const store = JSON.parse(localStorage.store || '{}')
  const later = (e, ms) => setTimeout(() => TWB.on(e), ms)
  window.cam = { on: false, k: 5500, gm: 0, mode: false, erro: '', album: [], luz: { k: 5327, gm: -0.6 }, chamadas: [] }
  window.Native = {
    ready: () => later({ t: 'insets', top: 32, bottom: 20 }, 0),
    load: (k) => store[k] || '',
    save: (k, v) => ((store[k] = v), (localStorage.store = JSON.stringify(store))),
    meter: (on) => (cam.meter = on),
    measure: () => later({ t: 'measured', ...cam.luz, approx: false, settled: true }, 60),
    connectIfNear: () => {},
    want: (t) => cam.chamadas.push('want ' + t),
    connect(senha, cartao) {
      cam.chamadas.push(`connect ${senha} ${cartao}`)
      later({ t: 'link', state: 'connecting', msg: 'Procurando a câmera' }, 0)
      if (senha === 'errada123') return later({ t: 'link', state: 'off', msg: 'Não entrei no Wi-Fi da câmera.' }, 40)
      cam.on = true
      later({ t: 'link', state: 'on', model: 'ZV-E10' }, 40)
      if (cartao) return Native.showCard(true)
      later({ t: 'camera', kelvinMode: cam.mode, k: cam.k, gm: cam.gm }, 60)
    },
    disconnect: () => ((cam.on = false), later({ t: 'link', state: 'off' }, 0)),
    apply(id, k, gm) {
      cam.chamadas.push(`apply ${k} ${gm}`)
      if (cam.erro) return later({ t: 'applied', id, error: cam.erro }, 40)
      Object.assign(cam, { k, gm, mode: true })
      later({ t: 'applied', id, k, gm, warning: null }, 40)
    },
    showCard(again) {
      cam.chamadas.push('showCard ' + again)
      if (cam.semCartao) return later({ t: 'card', state: 'refused' }, 50)
      if (cam.lido && !again) return
      cam.lido = true
      const itens = []
      const add = (id, name, date, size, kind) => itens.push({ id, name, date, size, kind })
      // fora de ordem, como no cartão: as pastas de vídeo vêm depois
      for (let i = 40; i > 0; i--) add(1000 + i, `DSC${String(i).padStart(5, '0')}.JPG`, `202612${i > 9 ? 29 : 28}T15${String(i).padStart(2, '0')}00`, 9e6 + i * 1e5, 'foto')
      add(1100, 'DSC00040.ARW', '20261229T154000', 25e6, 'raw')
      add(4294967295, 'C0002.MP4', '20261230T090000', 5.1e9, 'video')
      add(2001, 'C0001.MP4', '20261229T153030', 320e6, 'video')
      later({ t: 'files', items: [], first: true }, 60)
      for (let i = 0; i < itens.length; i += 12) {
        later({ t: 'files', items: itens.slice(i, i + 12), first: false }, 70 + i)
        later({ t: 'card', state: i + 12 < itens.length ? 'reading' : 'done', read: Math.min(i + 12, itens.length), total: itens.length }, 71 + i)
      }
      cam.itens = itens
    },
    thumbs(ids) {
      cam.pedidas = JSON.parse(ids)
      cam.pedidas.forEach((id, n) => later({ t: 'thumb', id, ok: id !== 2001 }, 10 + n * 4))
    },
    preview: (id) => later({ t: 'preview', id, ok: true }, 60),
    transfer(ids) {
      ids = JSON.parse(ids)
      cam.chamadas.push('transfer ' + ids.join())
      let t = 0
      let falhas = 0
      cam.timers = []
      ids.forEach((id, index) => {
        const it = cam.itens.find((x) => x.id === id)
        for (let p = 0; p <= 4; p++) cam.timers.push(later({ t: 'transfer', id, index, count: ids.length, bytes: (it.size * p) / 4 }, (t += 60)))
        const ruim = id === cam.ruim
        cam.timers.push(
          setTimeout(() => {
            if (!ruim) cam.album.unshift({ id: (it.kind === 'video' ? 'v' : 'i') + id, name: it.name, size: it.size, added: 1798624800, kind: it.kind })
            TWB.on({ t: 'saved', id, error: ruim ? 'O celular está sem espaço.' : null })
          }, (t += 20)),
        )
        falhas += ruim
      })
      cam.timers.push(later({ t: 'transferEnd', saved: ids.length - falhas, failed: falhas, msg: falhas ? 'O celular está sem espaço.' : '' }, t + 20))
      cam.pedido = ids
    },
    cancelTransfer() {
      cam.timers.forEach(clearTimeout)
      later({ t: 'transferEnd', saved: 0, failed: cam.pedido.length, msg: 'Transferência cancelada.' }, 30)
    },
    album: () => JSON.stringify(cam.album),
    open: (id) => (cam.chamadas.push('open ' + id), true),
    calibrate(k, gm) {
      cam.chamadas.push(`calibrate ${k} ${gm}`)
      later({ t: 'calibrated', ...cam.cal }, 400)
    },
    log: () => '21:40:11  TWB 0.1\n21:40:12  Câmera em 192.168.122.1',
    copyLog() {}, openWifi() {}, openAppSettings() {}, tap() {},
    frame: () => ((cam.quadros = (cam.quadros || 0) + 1), later(cam.semImagem ? { t: 'frame', n: 0, error: 'A câmera não mandou a imagem ao vivo.' } : { t: 'frame', n: cam.quadros, error: null }, 30)),
    skin: (linha) => (cam.chamadas.push('skin ' + linha), later({ t: 'skin', n: 9000, ...cam.pele }, 60)),
    status() {
      later({ t: 'status', kelvinMode: cam.mode, k: cam.k, gm: cam.gm, n: 9001, recording: false, heat: 0, iso: 800, ...cam.estado }, 40)
      if (!(cam.estado.seconds > 0)) later({ t: 'space', free: cam.livre }, 160)
    },
    pick: (q) => (cam.chamadas.push('pick ' + q), later({ t: 'picked', what: q, video: q === 'fantasma', end: true, error: null }, 40)),
    freeze: () => later({ t: 'picked', what: 'fantasma', live: true, error: null }, 20),
    ghostEnd: (fim) => (cam.chamadas.push('ghostEnd ' + fim), later({ t: 'picked', what: 'fantasma', video: true, end: fim, error: null }, 20)),
    map: (c, l, a, b) => ((cam.mapa = [c, l, a, b]), later({ t: 'map', cells: cam.luzes(c, l) }, 20)),
    buzz: () => cam.chamadas.push('buzz'),
    dim: (on) => (cam.apagada = on),
  }
}

/** Roda os passos em cada tamanho; sai com erro se algum falhar. */
module.exports = async (passos) => {
  const server = http.createServer((q, r) => {
    // miniaturas e prévias: no app vêm do lado nativo
    const cena = desenho(q.url)
    if (cena) return r.writeHead(200, { 'content-type': 'image/svg+xml' }).end(cena)
    const im = /^\/(camera|previa|celular)\/\w*?(\d+)/.exec(q.url)
    if (im) {
      const [w, h] = im[1] === 'previa' ? [1616, 1080] : [160, 120]
      return r.writeHead(200, { 'content-type': 'image/svg+xml' }).end(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 160 120"><rect width="160" height="120" fill="hsl(${(im[2] * 47) % 360} 45% 45%)"/><path d="M0 120 60 50l35 40 20-20 45 50z" fill="#0006"/></svg>`)
    }
    const f = path.join(root, new URL(q.url, 'http://x').pathname.replace(/^\/$/, '/index.html'))
    if (!f.startsWith(root) || !fs.existsSync(f)) return r.writeHead(404).end()
    r.writeHead(200, { 'content-type': mime[f.split('.').pop()] }).end(fs.readFileSync(f))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${server.address().port}/`
  const b = await chromium.launch()

  const tamanho = async ([w, h]) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    const p = await ctx.newPage()
    const erros = []
    p.on('pageerror', (e) => erros.push(String(e)))
    p.on('response', (r) => r.status() >= 400 && !r.url().endsWith('favicon.ico') && erros.push(r.url()))
    await p.addInitScript(nativo)
    await p.goto(url)
    const shot = async (n) => {
      await p.waitForTimeout(260)
      // nada pode vazar da largura nem ficar embaixo das abas
      const ruim = await p.evaluate(() => {
        const nav = document.querySelector('nav').getBoundingClientRect()
        const topo = document.querySelector('#topo img').getBoundingClientRect()
        const r = document.querySelector('#resultado')
        const m = []
        if (document.documentElement.scrollWidth > innerWidth) m.push('largura')
        for (const e of document.querySelectorAll('button, .valor, dd')) {
          const q = e.getBoundingClientRect()
          if (e.closest('.climas')) continue // essa fila rola para o lado
          if (q.width && (q.left < -1 || q.right > innerWidth + 1)) m.push(e.id || e.className || e.textContent)
          if (q.width && e.matches('button, .valor') && e.scrollWidth > e.clientWidth + 1) m.push('cortado: ' + (e.id || e.textContent))
        }
        if (r.getBoundingClientRect().height && r.getBoundingClientRect().top < topo.bottom) m.push('resultado encosta na logo')
        if (r.getBoundingClientRect().height && r.getBoundingClientRect().bottom > nav.top) m.push('resultado sob as abas')
        return m
      })
      assert.deepStrictEqual(ruim, [], `${w}x${h} ${n}: ${ruim}`)
      if (out) await p.screenshot({ path: path.join(out, `${w}x${h}-${n}.png`) })
    }
    const txt = (s) => p.textContent(s)
    const cam = (f) => p.evaluate(f)
    const fundo = process.env.TWB_FUNDO // foto para simular a imagem da câmera
    const comFundo = async () => {
      if (!fundo) return
      const d = fs.readFileSync(fundo).toString('base64')
      await p.evaluate((d) => {
        document.documentElement.style.background = `url(data:image/jpeg;base64,${d}) 0 0 / 100% 100%`
        setInterval(() => TWB.glass(d), 120)
      }, d)
    }
    await comFundo()

    await passos({ p, shot, txt, cam, comFundo, w, h })
    assert.deepStrictEqual(erros, [])
    console.log(`  ok  ${w}x${h}`)
    await ctx.close()
  }
  await Promise.all([[384, 832], [360, 640], [360, 780], [412, 915]].map(tamanho))
  await b.close()
  server.close()
}
process.on('unhandledRejection', (e) => {
  console.error(e)
  process.exit(1)
})
