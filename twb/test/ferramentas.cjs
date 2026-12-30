// As ferramentas da aba Medir e o Comparar cor da aba Fotos: node test/ferramentas.cjs [pasta-das-capturas]
const assert = require('assert')

require('./tela.cjs')(async ({ p, shot, txt, cam, h }) => {
  const abre = async (qual) => {
    await p.locator('[data-ferramentas]:visible').tap()
    await p.tap(`[data-abre=${qual}]`)
  }
  await p.evaluate(() => {
    cam.pele = { steps: -3.2, angle: 138.2, face: true, x: 0.5, y: 0.42, r: 0.13 }
    cam.estado = { battery: 18, seconds: -1, top: 1, bottom: 50 }
    cam.livre = 30e9
    cam.luzes = (c, l) => Array.from({ length: c * l }, (_, i) => (i === 0 ? null : i === 2 || i === 5 ? { k: 3100, gm: 0 } : { k: 5400 + i * 20, gm: -0.3 }))
    TWB.on({ t: 'live', k: 5400, gm: 0, settled: true })
  })

  // sem câmera: explica e leva para a conexão
  await p.locator('[data-ferramentas]:visible').tap()
  await shot('30-ferramentas')
  await p.tap('[data-abre=pele]')
  assert.match(await txt('#cam-msg'), /Conecte a câmera para usar a Pele certa/)
  await p.fill('#senha', 'abcd1234')
  await p.tap('#conectar')
  await p.waitForSelector('#status[data-s=on]')
  await p.tap('[data-ir=medir]')

  // pele: em outro modo de balanço, manda medir; depois sugere só parte e aplica
  await abre('pele')
  await p.waitForSelector('#cena.pronta')
  await p.waitForFunction(() => cam.quadros > 3) // a imagem segue ao vivo
  await p.tap('#painel-b')
  assert.match(await txt('#painel-texto'), /outro modo de balanço/)
  await p.tap('#painel-b')
  await p.tap('#disparo')
  await p.waitForSelector('#envio[data-s=ok]')
  const gm0 = await cam(() => window.cam.gm)
  await abre('pele')
  await p.tap('#painel-b')
  await p.waitForSelector('#cena.lida')
  assert.match(await txt('#painel-texto'), /puxa para o verde\. Sugiro G-M M2,5 no lugar de M0,5\. É uma estimativa/)
  const quadros = await cam(() => window.cam.quadros)
  await shot('31-pele')
  assert.ok((await cam(() => window.cam.quadros)) <= quadros + 1, 'com a leitura na tela, a imagem para')
  await p.tap('#painel-b')
  await p.waitForFunction(() => /Aplicado/.test(document.querySelector('#painel-texto').textContent))
  assert.equal(await cam(() => window.cam.gm), -2.5)
  await shot('32-pele-aplicada')
  await p.tap('#painel-c') // voltar
  await p.waitForFunction((g) => cam.gm === g, gm0)
  await p.waitForFunction(() => document.querySelector('#res-gm').textContent === 'M0,5') // o cartão do resultado acompanha

  // guarda a cor da pessoa; a leitura seguinte compara com ela e corrige tudo
  await p.waitForFunction(() => /Aplicado/.test(document.querySelector('#painel-texto').textContent))
  await p.evaluate(() => (cam.pele = { ...cam.pele, steps: 0.4, angle: 124.9 }))
  await p.tap('#painel-a')
  await p.waitForFunction(() => /no ponto/.test(document.querySelector('#painel-texto').textContent))
  await shot('33-pele-no-ponto')
  await p.tap('#painel-c')
  assert.match(await txt('#painel-texto'), /Cor guardada/)
  await p.evaluate(() => (cam.pele = { ...cam.pele, steps: 2.1, angle: 118, face: false }))
  await p.tap('#painel-a')
  await p.tap('#painel-b')
  await p.waitForFunction(() => /Sugiro/.test(document.querySelector('#painel-texto').textContent))
  assert.equal(await cam(() => window.cam.chamadas.at(-1)), 'skin 124.9')
  assert.match(await txt('#painel-texto'), /puxa para o magenta\. Sugiro G-M G1,5 no lugar de M0,5\. Não vi um rosto/)
  await p.evaluate(() => (cam.pele = { error: 'O rosto está escuro ou estourado demais para ler a pele. Melhore a luz nele e tente de novo.' }))
  await p.tap('#painel-a')
  await p.tap('#painel-c') // esquecer
  await p.tap('#painel-b')
  await p.waitForFunction(() => /escuro ou estourado/.test(document.querySelector('#painel-texto').textContent))
  assert.equal(await cam(() => window.cam.chamadas.at(-1)), 'skin 126')
  assert.equal(await p.evaluate(() => TWB.back()), true)
  assert.ok(await p.isHidden('#painel'))
  const parou = await cam(() => window.cam.quadros)
  await p.waitForTimeout(200)
  assert.ok((await cam(() => window.cam.quadros)) <= parou + 1, 'fechou o painel: a imagem ao vivo para')

  // antes de gravar: primeiro o que a câmera conta, depois o cartão
  await abre('conferir')
  await p.waitForSelector('[data-nome="Cartão"][data-s=espera]')
  assert.match(await txt('#painel-texto'), /Espere um instante/)
  await p.waitForSelector('[data-nome="Cartão"][data-s=ok]')
  const conta = (nome) => p.$eval(`[data-nome="${nome}"]`, (e) => `${e.dataset.s} ${e.querySelector('strong').textContent}`)
  assert.equal(await conta('Bateria'), 'atento 18%')
  assert.equal(await conta('Cartão'), 'ok 30,0 GB livres')
  assert.equal(await conta('Balanço'), 'ok 5.300 K, M0,5')
  assert.equal(await conta('Obturador'), 'atento 1/50')
  assert.equal(await conta('Exposição'), 'ok Boa')
  assert.match(await txt('#painel-texto'), /2 pontos pedem atenção/)
  await shot('34-conferir')
  await p.evaluate(() => (cam.estado = { battery: 80, seconds: 5400, top: 1, bottom: 60 }))
  await p.tap('#painel-a')
  await p.waitForFunction(() => /Pode gravar/.test(document.querySelector('#painel-texto').textContent))
  assert.equal(await conta('Cartão'), 'ok 1 h 30')
  for (const [top, bottom, bom, v] of [[1, 125, true, '1/125'], [1, 30, true, '1/30'], [1, 100, false, '1/100'], [1, 250, false, '1/250'], [4, 10, true, '0,4 s']]) {
    await p.evaluate((e) => TWB.on(e), { t: 'status', kelvinMode: true, k: 5300, gm: 0, battery: -1, seconds: 60, heat: 0, top, bottom, n: 0 })
    assert.equal(await conta('Obturador'), `${bom ? 'ok' : 'atento'} ${v}`)
  }
  assert.equal(await conta('Bateria'), 'nao –')
  await p.tap('#painel-fechar')

  // fantasma: congela, gira junto com a câmera, troca por um vídeo do celular
  await abre('fantasma')
  await p.waitForSelector('#cena.pronta')
  assert.ok(await p.isHidden('#fantasma-ajustes'))
  await p.tap('#painel-b')
  await p.waitForSelector('#cena-fantasma:not([hidden])')
  await p.tap('#painel-c')
  assert.equal(await p.getAttribute('#cena-fantasma', 'class'), 'v1')
  await p.waitForFunction(() => ((r) => r.height > r.width)(document.querySelector('#cena > div').getBoundingClientRect())) // a cena fica em pé
  await shot('35-fantasma-em-pe')
  await p.tap('#painel-c')
  await p.tap('#painel-c')
  assert.ok(await p.isHidden('#ponta'))
  await p.tap('#painel-a')
  await p.waitForSelector('#ponta:not([hidden])')
  await p.waitForTimeout(150)
  await shot('36-fantasma')
  await p.tap('[data-ponta=comeco]')
  await p.waitForFunction(() => cam.chamadas.at(-1) === 'ghostEnd false')
  await p.locator('#forca').fill('70')
  assert.equal(await p.$eval('#cena-fantasma', (e) => e.style.opacity), '0.7')
  await p.tap('#painel-fechar')
  await abre('fantasma') // o quadro continua guardado
  await p.waitForSelector('#cena-fantasma')
  await p.evaluate(() => (cam.semImagem = true))
  await p.tap('#painel-fechar')
  await abre('fantasma')
  await p.waitForFunction(() => /não mandou a imagem/.test(document.querySelector('#cena p').textContent))
  await p.evaluate(() => (cam.semImagem = false))
  await p.waitForSelector('#cena.pronta')
  await p.tap('#painel-fechar')

  // clima de um print: 60 mired mais quente e 1,5 casa verde, com desconto e sem contar a legenda
  await abre('reels')
  await p.tap('#painel-b')
  await p.waitForFunction(() => /O tom é/.test(document.querySelector('#painel-texto').textContent))
  assert.match(await txt('#painel-texto'), /bem mais quente, puxado para o verde \(G1\)/)
  await shot('37-reels')
  // uma foto de verdade, sem filtro, não vira clima
  const foto = require('fs').readFileSync(require('path').join(__dirname, 'rosto.jpg'))
  await p.route('**/escolhida/clima*', (r) => r.fulfill({ body: foto, contentType: 'image/jpeg' }))
  await p.tap('#painel-a')
  await p.waitForFunction(() => /cor neutra/.test(document.querySelector('#painel-texto').textContent))
  await p.unroute('**/escolhida/clima*')
  await p.tap('#painel-a')
  await p.waitForFunction(() => /O tom é/.test(document.querySelector('#painel-texto').textContent))
  await p.tap('#painel-b')
  assert.ok(await p.isHidden('#folha-tipo'))
  await p.fill('#nome', 'Reels da padaria')
  await shot('38-reels-salvar')
  await p.tap('#folha [type=submit]')
  assert.ok(await p.isHidden('#painel'))
  assert.equal(await txt('#lista-climas .nome'), 'Reels da padaria')
  const lido = await p.evaluate(() => st.climas[0])
  assert.ok(Math.abs(lido.mired + 50) <= 4 && lido.gm === 1, JSON.stringify(lido))
  await p.waitForFunction(() => cam.k > 6500) // o resultado aberto já foi com ele para a câmera
  await p.tap('[data-ir=medir]')

  // mapa: aponta a luz que destoa, e onde
  await abre('mapa')
  await p.waitForSelector('#areas .fora')
  assert.match(await txt('#mapa p'), /A luz em cima à direita é mais amarelada: 3\.100\sK, contra 5\.[45]00\sK/)
  assert.equal(await p.locator('#areas .fora').count(), 2)
  await shot('39-mapa')
  const [, , a, b] = await cam(() => window.cam.mapa)
  assert.ok(a > 0.15 && b < 0.85 && b - a > 0.2, `faixa da tela ${a} a ${b}`)
  await p.evaluate(() => (cam.luzes = (c, l) => Array(c * l).fill({ k: 4000, gm: 0 })))
  await p.tap('#mapa button')
  await abre('mapa')
  await p.waitForFunction(() => /igual na cena toda, perto de 4\.000\sK/.test(document.querySelector('#mapa p').textContent))
  await p.evaluate(() => (cam.luzes = (c, l) => Array(c * l).fill(null)))
  await p.tap('#mapa button')
  await abre('mapa')
  await p.waitForFunction(() => /escuro ou colorido demais/.test(document.querySelector('#mapa p').textContent))
  await p.tap('[data-ir=salvos]')
  assert.equal(await p.evaluate(() => mapa.on), false)
  await p.tap('[data-ir=medir]')

  // vigia: uma nuvem rápida não avisa; a mudança que fica, sim
  const luz = (k, gm, ms) =>
    p.evaluate(
      ([k, gm, ms]) =>
        new Promise((fim) => {
          const t = setInterval(() => TWB.on({ t: 'live', k, gm, settled: true }), 8)
          setTimeout(() => fim(clearInterval(t)), ms)
        }),
      [k, gm, ms],
    )
  await p.evaluate(() => (vigia.espera = 700))
  await abre('vigia')
  await luz(5500, 0, 400)
  assert.equal(await cam(() => window.cam.apagada), true)
  await shot('40-vigia')
  await luz(4500, 0, 450)
  await luz(5500, 0, 600)
  assert.ok(await p.isHidden('#vigia .acoes'), 'nuvem rápida')
  await luz(4500, 0, 1500)
  assert.ok(await p.isVisible('#vigia .acoes'))
  assert.ok(await cam(() => window.cam.chamadas.includes('buzz') && !window.cam.apagada))
  assert.match(await txt('#vigia p'), /Era 5\.500 K\. Agora é 4\.500 K, mais amarelada/)
  await shot('41-vigia-alerta')
  await p.tap('#vigia-sim')
  await p.waitForSelector('#envio[data-s=ok]')
  assert.match(await txt('#res-nota'), /neutro desta luz, que é 4\.500 K/)
  await p.tap('#resultado [data-clima=neutro]')
  await p.waitForFunction(() => cam.k === 4500)

  // comparar cor: o vídeo mais verde do dia ganha a marca
  await p.tap('[data-ir=fotos]')
  await p.waitForFunction(() => fo.estado === 'done')
  await p.evaluate(() => {
    const items = [1, 2, 3, 4, 5].map((n) => ({ id: 3000 + n, name: `C100${n}.MP4`, date: `20261227T1${n}0000`, size: 4e8, kind: 'video' }))
    TWB.on({ t: 'files', items, first: false })
  })
  const dia = p.locator('#galeria [data-dia="20261227"]')
  assert.equal(await p.locator('[data-compara]:visible').count(), 1, 'só no dia com 3 vídeos ou mais')
  await dia.locator('[data-compara]').scrollIntoViewIfNeeded()
  await dia.locator('[data-compara]').tap()
  await p.waitForSelector('.mini.torta')
  assert.equal(await p.locator('.mini.torta').count(), 1)
  assert.match(await dia.locator('.fiscal').textContent(), /1 vídeo foge da cor dos outros: C1005 mais verde\. Pode ser a cena/)
  await dia.scrollIntoViewIfNeeded()
  await shot('42-comparar-cor')
  await p.locator('.mini.torta .ver').tap()
  assert.match(await txt('#visor span'), /mais verde/)
  await p.tap('#visor-fechar')

  // a queda da câmera fecha o painel
  await p.tap('[data-ir=medir]')
  await abre('fantasma')
  await p.evaluate(() => TWB.on({ t: 'link', state: 'off', msg: '' }))
  assert.ok(await p.isHidden('#painel'))
})
