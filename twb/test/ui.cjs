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
  window.cam = { on: false, k: 5500, gm: 0, mode: false, erro: '', luz: { k: 5327, gm: -0.6 }, chamadas: [] }
  window.Native = {
    ready: () => later({ t: 'insets', top: 32, bottom: 20 }, 0),
    load: (k) => store[k] || '',
    save: (k, v) => ((store[k] = v), (localStorage.store = JSON.stringify(store))),
    meter: (on) => (cam.meter = on),
    measure: () => later({ t: 'measured', ...cam.luz, approx: false, settled: true }, 60),
    connectIfNear: () => {},
    connect(senha) {
      cam.chamadas.push('connect ' + senha)
      later({ t: 'link', state: 'connecting', msg: 'Procurando a câmera' }, 0)
      if (senha === 'errada123') return later({ t: 'link', state: 'off', msg: 'Não entrei no Wi-Fi da câmera.' }, 40)
      cam.on = true
      later({ t: 'link', state: 'on', model: 'ZV-E10' }, 40)
      later({ t: 'camera', kelvinMode: cam.mode, k: cam.k, gm: cam.gm }, 60)
    },
    disconnect: () => ((cam.on = false), later({ t: 'link', state: 'off' }, 0)),
    apply(id, k, gm) {
      cam.chamadas.push(`apply ${k} ${gm}`)
      if (cam.erro) return later({ t: 'applied', id, error: cam.erro }, 40)
      Object.assign(cam, { k, gm, mode: true })
      later({ t: 'applied', id, k, gm, warning: null }, 40)
    },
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
    const f = path.join(root, new URL(q.url, 'http://x').pathname.replace(/^\/$/, '/index.html'))
    if (!f.startsWith(root) || !fs.existsSync(f)) return r.writeHead(404).end()
    r.writeHead(200, { 'content-type': mime[f.split('.').pop()] }).end(fs.readFileSync(f))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${server.address().port}/`
  const b = await chromium.launch()

  for (const [w, h] of [[384, 832], [360, 640], [412, 915]]) {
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
          if (q.width && (q.left < -1 || q.right > innerWidth + 1)) m.push(e.id || e.className || e.textContent)
          if (q.width && e.matches('button, .valor') && e.scrollWidth > e.clientWidth + 1) m.push('cortado: ' + (e.id || e.textContent))
        }
        if (r.getBoundingClientRect().height && r.getBoundingClientRect().top < topo.bottom) m.push('resultado encosta na logo')
        if (r.getBoundingClientRect().height && r.getBoundingClientRect().bottom > nav.top) m.push('resultado sob as abas')
        return m
      })
      assert.deepStrictEqual(ruim, [], `${w}x${h} ${n}: ${ruim}`)
      if (out) await p.screenshot({ path: path.join(out, `${w}-${n}.png`) })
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
    assert.deepStrictEqual(erros, [])
    console.log(`  ok  ${w}x${h}`)
    await ctx.close()
  }
  await b.close()
  server.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
