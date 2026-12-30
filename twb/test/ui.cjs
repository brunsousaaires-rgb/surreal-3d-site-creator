// Interface no Chromium com o lado nativo simulado: node test/ui.cjs [pasta-das-capturas]
const { chromium } = require('playwright')
const http = require('http')
const fs = require('fs')
const path = require('path')
const assert = require('assert')

const root = path.join(__dirname, '../assets/ui')
const out = process.argv[2]
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', ttf: 'font/ttf' }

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
  }
}

;(async () => {
  const server = http.createServer((q, r) => {
    // miniaturas e prévias: no app vêm do lado nativo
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

    // medir sem câmera: mostra o que digitar
    await p.evaluate(() => TWB.on({ t: 'live', k: 5327, gm: -0.6 }))
    assert.equal(await txt('#vivo-k'), '5.300')
    assert.equal(await txt('#vivo-gm'), 'M0,5')
    await shot('1-medir')
    await p.tap('#disparo')
    await p.waitForSelector('#resultado:not([hidden])')
    assert.match(await txt('#res-nota'), /5\.300 K e M0,5/)
    await shot('2-sem-camera')

    // senha errada explica; certa conecta e manda sozinho o que estava medido
    await p.tap('#envio')
    await p.fill('#senha', 'errada123')
    await p.tap('#conectar')
    await p.waitForFunction(() => /Não entrei/.test(document.querySelector('#cam-msg').textContent))
    await shot('3-senha-errada')
    await p.fill('#senha', 'abcd1234')
    await p.tap('#conectar')
    await p.waitForFunction(() => cam.chamadas.includes('apply 5300 -0.5'))
    await shot('4-camera')

    // medir conectado: vai sozinho, Kelvin e G-M
    await p.tap('[data-ir=medir]')
    await p.tap('#de-novo')
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=ok]')
    assert.deepStrictEqual(await cam(() => [window.cam.k, window.cam.gm]), [5300, -0.5])
    await shot('6-aplicado')

    // ajuste: vários toques viram um envio; a correção vale para a próxima medição
    const antes = await cam(() => window.cam.chamadas.length)
    await p.tap('[data-k="100"]')
    await p.tap('[data-k="100"]')
    await p.tap('[data-gm="-0.5"]')
    await p.waitForFunction(() => window.cam.k === 5500 && window.cam.gm === -1)
    assert.equal(await cam(() => window.cam.chamadas.length), antes + 1)
    await shot('7-ajustado')
    await p.tap('#lembrar')
    await p.tap('#de-novo')
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=ok]')
    assert.equal(await txt('#res-k'), '5.500')
    assert.equal(await txt('#res-gm'), 'M1')
    assert.ok(await p.isHidden('#lembrar'))

    // climas: a diferença é somada ao neutro desta luz, e volta ao neutro sem sobra
    await p.tap('#resultado [data-clima=dourado]')
    await p.waitForFunction(() => window.cam.k === 7500 && window.cam.gm === -1)
    assert.match(await txt('#res-nota'), /Fim de tarde.*5\.500 K e M1/)
    assert.ok(await p.isHidden('#lembrar'))
    await shot('7b-clima')
    await p.tap('[data-gm="0.5"]')
    await p.waitForFunction(() => window.cam.gm === -0.5)
    await p.tap('#salvar')
    await p.tap('[data-folha=clima]')
    assert.match(await txt('#folha p'), /Vale em qualquer luz: bem mais quente, puxado para o verde/)
    await shot('8b-salvar-clima')
    await p.fill('#nome', 'Café da manhã')
    await p.tap('#folha [type=submit]')
    assert.equal(await txt('#lista-climas .nome'), 'Café da manhã')
    await p.tap('[data-ir=medir]')
    await p.tap('#de-novo')
    // noutra luz, o mesmo clima dá outro Kelvin
    await p.evaluate(() => ((window.cam.luzAntes = window.cam.luz), (window.cam.luz = { k: 3200, gm: 0.1 })))
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=ok]')
    const quente = await cam(() => [window.cam.k, window.cam.gm])
    assert.ok(quente[0] >= 3700 && quente[0] <= 4000 && quente[1] === 0, `clima em 3200 K: ${quente}`)
    await p.tap('#de-novo')
    await p.evaluate(() => (window.cam.luz = window.cam.luzAntes))
    await p.tap('#ao-vivo [data-clima=neutro]')
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=ok]')
    assert.deepStrictEqual(await cam(() => [window.cam.k, window.cam.gm]), [5500, -1])
    await p.tap('[data-ir=salvos]')
    await p.tap('#lista-climas .lapis')
    await p.tap('#folha-nao') // excluir
    assert.ok(await p.isHidden('#bloco-climas'))
    await p.tap('[data-ir=medir]')

    // salvar, com nome que tentaria virar HTML
    await p.tap('#salvar')
    await shot('8-salvar')
    await p.fill('#nome', '<b>Quadra</b>, noite')
    await p.tap('#folha [type=submit]')
    assert.equal(await txt('#lista .nome'), '<b>Quadra</b>, noite')
    await p.tap('#lista .lapis')
    await p.fill('#nome', 'Quadra, noite')
    await p.tap('#folha [type=submit]')
    await p.evaluate(() => {
      const s = JSON.parse(JSON.parse(localStorage.store).salvos)
      s.push({ id: 1, nome: 'Loja, vitrine de manhã com sol forte', k: 6200, gm: -1.5 }, { id: 2, nome: 'Estúdio, softbox', k: 3200, gm: 0 })
      Native.save('salvos', JSON.stringify(s))
    })
    await p.reload()
    await comFundo()
    await p.evaluate(() => Native.connect('abcd1234'))
    await p.waitForSelector('#status[data-s=on]')
    await p.tap('[data-ir=salvos]')
    assert.equal(await p.locator('#lista li').count(), 3)
    await p.locator('#lista .usar').nth(2).tap()
    await p.waitForSelector('#lista [data-s=ok]')
    assert.equal(await cam(() => window.cam.k), 3200)
    await shot('9-salvos')

    // alguém gira o Kelvin na própria câmera: o salvo deixa de aparecer como aplicado
    await p.evaluate(() => TWB.on({ t: 'camera', kelvinMode: true, k: 4000, gm: 0 }))
    assert.equal(await p.locator('#lista [data-s=ok]').count(), 0)

    // erro da câmera, e a tela continua utilizável
    await p.tap('[data-ir=medir]')
    await p.evaluate(() => (window.cam.erro = 'A câmera recebeu, mas não mudou a temperatura de cor. Confira se ela não está em Auto inteligente, gravando ou com um menu aberto.'))
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=erro]')
    await shot('10-erro')
    await p.evaluate(() => (window.cam.erro = ''))
    await p.tap('#envio')
    await p.waitForSelector('#envio[data-s=ok]')

    // Voltar do Android e correção
    assert.equal(await p.evaluate(() => TWB.back()), true)
    assert.equal(await p.evaluate(() => TWB.back()), false)
    await p.tap('[data-ir=camera]')
    assert.match(await txt('#cor-texto'), /\+\d+ K/)
    await p.locator('#cor-zerar').tap()
    assert.ok(await p.isHidden('#cor'))

    // calibrar: primeiro falha e explica; depois guarda a diferença e usa na medição seguinte
    for (const cal of [{ error: 'A folha está escura demais na ZV-E10. Clareie a exposição e tente de novo.' }, { k: 5630, gm: 1.1 }]) {
      await p.evaluate((c) => (window.cam.cal = c), cal)
      await p.tap('#calibrar')
      await shot('11-calibrar')
      await p.tap('#disparo')
      await p.waitForFunction(() => /Procurando o branco/.test(document.querySelector('#guia p').textContent))
      await shot('12-calibrando')
      if (cal.error) await p.waitForFunction(() => /escura demais/.test(document.querySelector('#cam-msg').textContent))
    }
    await p.waitForSelector('#envio[data-s=ok]')
    assert.deepStrictEqual(await cam(() => [window.cam.k, window.cam.gm]), [5600, 1])
    assert.match(await txt('#res-nota'), /Calibrado/)
    await shot('13-calibrado')
    await p.tap('#de-novo')
    assert.ok(await p.isHidden('#guia'))
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=ok]')
    assert.equal(await txt('#res-gm'), 'G1')
    await p.tap('[data-ir=camera]')
    assert.match(await txt('#cor-texto'), /pela calibração/)
    assert.equal(await txt('#cam-msg'), '')
    await shot('14-camera-calibrada')
    await p.tap('#calibrar') // desistir volta para a aba Câmera
    await p.tap('#guia button')
    assert.equal(await p.evaluate(() => document.body.dataset.tab), 'camera')

    // fotos: uma conexão só; se a câmera estiver em PC Remoto, explica como trocar
    await cam(() => (window.cam.semCartao = true))
    await p.tap('[data-ir=fotos]')
    assert.match(await txt('#fotos-aviso p'), /não mostra o cartão/)
    await shot('20-fotos-pc-remoto')
    await p.tap('#fotos-aviso button')
    await p.waitForSelector('#campo-senha:not([hidden])')
    assert.equal(await p.inputValue('#senha'), 'abcd1234')
    assert.match(await txt('#cam-msg'), /Prepare a câmera/)
    assert.match(await p.innerText('#preparar ol'), /Excluir/)
    await cam(() => (window.cam.semCartao = false))
    await shot('21-fotos-conectar')
    await p.fill('#senha', 'cartao99')
    await p.tap('#conectar')
    await p.waitForSelector('#status[data-s=on]')
    assert.ok(await cam(() => window.cam.chamadas.includes('connect cartao99 false')))
    await p.tap('[data-ir=fotos]')
    await p.waitForFunction(() => document.querySelectorAll('.mini').length === 43)
    await p.waitForFunction(() => document.querySelector('#fotos-estado').textContent === '43 arquivos no cartão')
    assert.deepStrictEqual(await p.$$eval('#galeria h2', (h) => h.map((x) => x.textContent.slice(0, 6))), ['30 dez', '29 dez', '28 dez'])
    assert.deepStrictEqual(await p.$$eval('.mini', (c) => c.slice(0, 3).map((x) => x.item.name)), ['C0002.MP4', 'DSC00040.JPG', 'DSC00040.ARW'])
    await p.waitForSelector('.mini.pronta')
    await p.waitForTimeout(500)
    assert.ok((await cam(() => window.cam.pedidas.length)) < 40, 'só pede as miniaturas visíveis')
    await shot('22-fotos')

    // a logo some com a rolagem e volta; a pílula desliza; só se animam transform, opacity e filter
    const logo = () => p.evaluate(() => +getComputedStyle(document.querySelector('#topo img')).opacity)
    const rola = (y) => p.evaluate((y) => ((document.querySelector('#fotos').scrollTop = y), new Promise((r) => setTimeout(r, 120))), y)
    await rola(32)
    assert.equal(await logo(), 0.5)
    await rola(300)
    assert.equal(await logo(), 0)
    await shot('22b-rolada')
    await p.tap('[data-ir=salvos]')
    const animadas = await p.evaluate(() => [...new Set(document.getAnimations().flatMap((a) => a.effect.getKeyframes().flatMap(Object.keys)))])
    assert.ok(animadas.includes('transform') && animadas.includes('filter'), `animadas: ${animadas}`)
    assert.deepStrictEqual(animadas.filter((k) => !['transform', 'opacity', 'filter', 'offset', 'computedOffset', 'easing', 'composite'].includes(k)), [])
    await p.waitForTimeout(450)
    assert.equal(await logo(), 1)
    const centro = (s) => p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.round(r.left + r.width / 2) }, s)
    await p.waitForTimeout(150)
    assert.ok(Math.abs((await centro('nav .pilula')) - (await centro('nav [data-ir=salvos]'))) <= 1)
    await p.tap('[data-ir=fotos]')
    await rola(0)
    assert.equal(await logo(), 1)

    // vídeo sem miniatura na câmera: ícone até baixar, depois a do celular
    await p.tap('[data-tipo=video]')
    assert.equal(await p.locator('.mini').count(), 2)
    // o tipo escolhido passa a ser lido primeiro, e o estado diz isso
    assert.ok(await cam(() => window.cam.chamadas.includes('want video')))
    assert.equal(await txt('#fotos-estado'), '2 vídeos no cartão')
    await p.evaluate(() => TWB.on({ t: 'card', state: 'reading', msg: '', read: 12, total: 300 }))
    assert.equal(await txt('#fotos-estado'), 'lendo vídeos primeiro: 12 de 300')
    await p.evaluate(() => TWB.on({ t: 'card', state: 'done', msg: '', read: 300, total: 300 }))
    await p.waitForTimeout(250)
    assert.equal(await p.locator('.mini.pronta').count(), 1)
    await p.locator('.mini .marca').nth(1).tap()
    assert.match(await txt('#barra'), /1 escolhido320 MB/)
    await shot('23-escolhido')
    await p.tap('#barra-sim')
    await p.waitForFunction(() => /1 de 1 · C0001/.test(document.querySelector('#barra').textContent))
    await shot('24-baixando')
    await p.waitForFunction(() => /1 arquivo salvo/.test(document.querySelector('#barra').textContent))
    await p.waitForFunction(() => document.querySelectorAll('.mini.pronta').length === 2)
    assert.equal(await p.locator('.mini.baixada').count(), 1)
    await shot('25-baixado')
    await p.tap('#barra-sim')
    assert.equal(await p.getAttribute('[data-onde=celular]', 'aria-pressed'), 'true')
    await p.locator('.mini .ver').first().tap()
    assert.ok(await cam(() => window.cam.chamadas.includes('open v2001')))
    await p.tap('[data-onde=camera]')
    await p.tap('[data-tipo=""]')

    // take bom: a marca acha o último vídeo gravado antes dela; uma marca sem vídeo por perto avisa
    await p.tap('[data-tipo=bom]')
    assert.match(await txt('#fotos-aviso p'), /Nenhum take bom ainda/)
    const marca = async (quando) => {
      await p.evaluate((t) => {
        window.agoraDeVerdade ??= Date.now
        Date.now = () => new Date(t).getTime()
      }, quando)
      await p.tap('[data-ir=medir]')
      await p.locator('.take:visible').tap()
      await p.evaluate(() => (Date.now = window.agoraDeVerdade))
    }
    await marca('2026-12-29T19:00:00')
    await p.tap('[data-ir=fotos]')
    assert.match(await txt('#fotos-aviso p'), /1 marca não achou o vídeo.*data e a hora/)
    await marca('2026-12-30T09:03:10')
    assert.match(await txt('#toque'), /09:03/)
    await shot('25b-take-bom')
    await p.tap('#toque button') // desfazer
    await p.tap('[data-ir=fotos]')
    assert.equal(await p.locator('.mini').count(), 0)
    await marca('2026-12-30T09:03:10')
    await p.tap('[data-ir=fotos]')
    assert.deepStrictEqual(await p.$$eval('.mini', (c) => c.map((x) => x.item.name)), ['C0002.MP4'])
    assert.match(await txt('#barra'), /1 take bom5,1 GB/)
    await shot('25c-bons')
    await p.tap('#barra-sim')
    await p.waitForFunction(() => window.cam.chamadas.at(-1) === 'transfer 4294967295')
    await p.waitForFunction(() => /1 arquivo salvo/.test(document.querySelector('#barra').textContent))
    await p.tap('#barra-sim') // Ver
    assert.equal(await p.locator('.mini').count(), 1, 'no celular, o filtro também mostra só o take bom')
    await p.tap('[data-onde=camera]')
    assert.ok(await p.isHidden('#barra'), 'já baixado, não oferece de novo')
    await p.locator('.mini .ver').tap()
    await p.tap('#visor-bom') // tirar a estrela à mão vale mais que a marca
    await p.tap('#visor-fechar')
    assert.equal(await p.locator('.mini').count(), 0)
    await p.evaluate(() => Native.save('estrelas', '{}'))

    // repetir a luz: o balanço que a câmera tinha na hora do vídeo, com ressalva se mudou longe do app
    await p.evaluate(() => {
      const t = (s) => new Date(s).getTime()
      st.historico = [
        { t: t('2026-12-29T15:00:00'), k: 4500, gm: -1, salto: false },
        { t: t('2026-12-29T16:00:00'), k: 0, gm: 0, salto: false },
        { t: t('2026-12-30T08:00:00'), k: 3800, gm: 0, salto: false },
        { t: t('2026-12-30T12:00:00'), k: 6000, gm: 0, salto: true },
      ]
    })
    await p.tap('[data-tipo=video]')
    await p.locator('.mini .ver').first().tap()
    assert.equal(await txt('#visor-luz'), 'Repetir esta luz: talvez 3.800 K')
    await p.tap('#visor-fechar')
    await p.locator('.mini .ver').nth(1).tap()
    assert.equal(await txt('#visor-luz'), 'Repetir esta luz: 4.500 K, M1')
    await shot('25d-visor-video')
    await p.tap('#visor-luz')
    await p.waitForSelector('#envio[data-s=ok]')
    assert.deepStrictEqual(await cam(() => [window.cam.k, window.cam.gm]), [4500, -1])
    assert.match(await txt('#res-nota'), /mesmo balanço de C0001\.MP4/)
    assert.ok(await p.isHidden('#resultado .climas'))
    await shot('25e-repetida')
    await p.tap('#de-novo')
    await p.tap('[data-ir=fotos]')
    await p.tap('[data-tipo=""]')

    // foto grande antes de baixar; depois de baixada, abre no celular
    await p.locator('.mini .ver').nth(1).tap()
    await p.waitForFunction(() => /previa/.test(document.querySelector('#visor img').src))
    await shot('26-visor')
    await p.tap('#visor-baixar')
    await p.waitForFunction(() => /arquivo salvo/.test(document.querySelector('#barra').textContent))
    await p.tap('#barra-nao')
    assert.ok(await p.isHidden('#barra'))
    await p.locator('.mini .ver').nth(1).tap()
    assert.equal(await txt('#visor-baixar'), 'Abrir no celular')
    assert.equal(await p.evaluate(() => TWB.back()), true)
    assert.ok(await p.isHidden('#visor'))

    // um dia inteiro, com um arquivo que falha: dá para repetir só ele
    await cam(() => (window.cam.ruim = 1005))
    await p.locator('[data-escolhe-dia]').nth(2).tap()
    assert.match(await txt('#barra b'), /9 escolhidos/)
    await p.tap('#barra-sim')
    await p.waitForFunction(() => /sem espaço/.test(document.querySelector('#barra').textContent), null, { timeout: 8000 })
    assert.match(await txt('#barra span'), /8 salvos, 1 faltando/)
    await shot('27-faltou')
    await p.tap('#barra-sim')
    await p.waitForFunction(() => window.cam.chamadas.at(-1) === 'transfer 1005')
    await p.tap('#barra-nao')
    await p.waitForFunction(() => /cancelada/.test(document.querySelector('#barra').textContent))
    await p.tap('#barra-nao')

    // medir nesta conexão também envia; e a queda limpa a galeria
    await p.tap('[data-ir=medir]')
    await p.tap('#disparo')
    await p.waitForSelector('#envio[data-s=ok]')
    await p.tap('[data-ir=fotos]')
    await p.evaluate(() => TWB.on({ t: 'link', state: 'off', msg: '' }))
    assert.equal(await p.locator('.mini').count(), 0)
    await shot('28-fotos-desligada')
    await p.tap('#fotos-aviso button') // a senha já está guardada: conecta direto
    await p.waitForSelector('#status[data-s=on]')
    assert.deepStrictEqual(erros, [])
    console.log(`  ok  ${w}x${h}`)
    await ctx.close()
  }
  await Promise.all([[384, 832], [360, 640], [360, 780], [412, 915]].map(tamanho))
  await b.close()
  server.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
