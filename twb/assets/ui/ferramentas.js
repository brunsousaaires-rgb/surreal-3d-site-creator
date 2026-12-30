'use strict'
// As ferramentas da aba Medir e o "Comparar cor" da aba Fotos. Usa o que o app.js define.

const mistura = (a, b, t) => a + (b - a) * t
const meio = (l) => [...l].sort((a, b) => a - b)[l.length >> 1]
/** Só mexe na tela quando o texto muda. */
const poe = (s, t) => $(s).textContent !== t && ($(s).textContent = t)
const pct = (v) => `${Math.round(v * 100)}%`

// ---- contas com imagens ----
/** Os pontos de uma imagem reduzida, como [r, g, b, a, ...]. */
function pontos(im, largura, recorte = [0, 0, 1, 1]) {
  const [x0, y0, x1, y1] = recorte
  const W = im.naturalWidth
  const H = im.naturalHeight
  const c = document.createElement('canvas')
  c.width = largura
  c.height = Math.max(1, Math.round((largura * H * (y1 - y0)) / (W * (x1 - x0))))
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(im, W * x0, H * y0, W * (x1 - x0), H * (y1 - y0), 0, 0, c.width, c.height)
  return g.getImageData(0, 0, c.width, c.height).data
}

const desvio = ([r, g, b]) => ({ mired: -Math.log(r / b) / 0.0045, gm: Math.log(g / Math.sqrt(r * b)) / 0.028 })

/**
 * Quanto a imagem toda puxa para o quente ou o frio (mired, na escala dos climas) e para o verde ou
 * o magenta (casas). Dá mais peso ao que é claro, onde a cor da luz aparece melhor que a dos objetos.
 * `sat`: acima desta saturação, a cor é do objeto e não da luz.
 */
function tomDe(px, sat = 0.45) {
  const s = [0, 0, 0]
  let n = 0
  for (let i = 0; i < px.length; i += 4) {
    const c = [px[i], px[i + 1], px[i + 2]]
    const hi = Math.max(...c)
    const lo = Math.min(...c)
    if (hi < 32 || lo > 244 || hi > 252 || (hi - lo) / hi > sat) continue // tarja, letra, estouro e objeto colorido
    for (let j = 0; j < 3; j++) s[j] += (c[j] / 255) ** 5
    n++
  }
  if (n < px.length / 4 / 12) return null
  return desvio(s.map((v) => (v / n) ** 0.2))
}

/** O mesmo, só com o terço menos colorido dos pontos. */
function tomDosCinzas(px) {
  const l = []
  for (let i = 0; i < px.length; i += 4) {
    const hi = Math.max(px[i], px[i + 1], px[i + 2])
    const lo = Math.min(px[i], px[i + 1], px[i + 2])
    if (hi >= 32 && hi <= 252 && lo <= 244) l.push([(hi - lo) / hi, i])
  }
  l.sort((a, b) => a[0] - b[0])
  const q = l.slice(0, Math.ceil(l.length / 3))
  return desvio([0, 1, 2].map((j) => q.reduce((s, x) => s + px[x[1] + j], 0) / q.length))
}

/**
 * O clima de um print. Madeira, pele e roupa puxam qualquer foto sem filtro: fica com a leitura mais
 * contida das duas e desconta o que é comum em imagem sem tratamento.
 */
function climaDoPrint(px) {
  const a = tomDe(px) || tomDe(px, 0.72)
  if (!a) return null
  const b = tomDosCinzas(px)
  const contido = (x, y, comum) => (x * y <= 0 ? 0 : Math.sign(x) * Math.max(0, Math.min(Math.abs(x), Math.abs(y)) - comum))
  return { mired: Math.round(limita(contido(a.mired, b.mired, 10), -90, 90)), gm: arredGm(limita(contido(a.gm, b.gm, 0.6), -3, 3)) }
}

/** Quanto da imagem está estourado e quanto está preto. */
function exposicao(px) {
  let claro = 0
  let escuro = 0
  for (let i = 0; i < px.length; i += 4) {
    const y = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]
    if (y > 248) claro++
    else if (y < 14) escuro++
  }
  const n = px.length / 4
  return { claro: claro / n, escuro: escuro / n }
}

async function abreImagem(url) {
  const im = new Image()
  im.src = url
  await im.decode()
  return im
}

// ---- o painel ----
const painel = { qual: '' }
const NOMES = { conferir: 'Antes de gravar', pele: 'Pele certa', fantasma: 'Fantasma', reels: 'Clima de um print' }

function botoes(a, b, c) {
  for (const [id, v] of [['#painel-a', a], ['#painel-b', b], ['#painel-c', c]]) {
    $(id).hidden = !v
    if (!v) continue
    $(id).textContent = v[0]
    $(id).onclick = v[1] || null
    $(id).disabled = !v[1]
  }
}
const diz = (t) => ($('#painel-texto').textContent = t)

function abrePainel(qual) {
  if (qual !== 'reels' && st.link !== 'on') {
    vai('camera')
    $('#cam-msg').textContent = `Conecte a câmera para usar ${{ conferir: 'a conferência', pele: 'a Pele certa', fantasma: 'o Fantasma' }[qual]}.`
    return
  }
  painel.qual = qual
  $('#painel').dataset.qual = qual
  $('#painel h2').textContent = NOMES[qual]
  $('#cena').className = ''
  $('#cena-vivo').removeAttribute('src')
  $('#cena-vivo').className = ''
  $('#cena p').textContent = qual === 'reels' ? '' : 'Abrindo a imagem da ZV-E10'
  $('#conferencia').replaceChildren()
  diz('')
  botoes()
  $('#painel').hidden = false
  ;({ conferir: abreConferir, pele: abrePele, fantasma: abreFantasma, reels: abreReels })[qual]()
}
function fechaPainel() {
  painel.qual = ''
  vivo.on = false
  $('#painel').hidden = true
}

function mostraNaCena(im) {
  const deitada = im.classList.contains('v1') || im.classList.contains('v3')
  const ar = im.naturalWidth / im.naturalHeight || 16 / 9
  $('#cena').style.setProperty('--ar', deitada ? 1 / ar : ar)
  $('#cena').classList.add('pronta')
}

// ---- imagem ao vivo ----
const vivo = { on: false, esperando: false }
function pedeQuadro() {
  if (!vivo.on || vivo.esperando) return
  vivo.esperando = true
  Native.frame()
}
function ligaVivo() {
  $('#cena').classList.remove('lida')
  vivo.on = true
  pedeQuadro()
}
eventos.frame = ({ n, error }) => {
  vivo.esperando = false
  if (!vivo.on) return
  if (!n) {
    if (error && !$('#cena').classList.contains('pronta')) $('#cena p').textContent = error
    return setTimeout(pedeQuadro, 1200)
  }
  const im = $('#cena-vivo')
  im.onload = () => {
    if (!vivo.on) return
    mostraNaCena(im)
    pedeQuadro()
  }
  im.onerror = () => setTimeout(pedeQuadro, 500)
  im.src = `vivo/${n}`
}

// ---- pele certa ----
/** Matiz da pele no plano Cb-Cr: a da ColorChecker, ou a que a pessoa guardou. */
const LINHA = 126
const pele = { linha: ler('pele', null) }

function abrePele(nota) {
  diz(nota || `Aponte a ZV-E10 para a pessoa, com o rosto de frente e na luz da cena. ${pele.linha === null ? 'Meça a luz antes: aqui só o verde e o magenta mudam.' : 'Vou comparar com a cor que você guardou.'}`)
  botoes(null, ['Ler a pele', lePele], pele.linha === null ? null : ['Esquecer a cor guardada', esquecePele])
  ligaVivo()
}
function lePele() {
  if (!st.camera?.kelvinMode) {
    diz('A ZV-E10 está em outro modo de balanço. Meça a luz primeiro e volte aqui.')
    return botoes(null, ['Medir a luz', fechaPainel])
  }
  vivo.on = false
  diz('Lendo a pele. Não mexa na câmera.')
  botoes(null, ['Lendo', null])
  Native.skin(pele.linha ?? LINHA)
}
function esquecePele() {
  pele.linha = null
  guardar('pele', null)
  abrePele('Cor esquecida. A próxima leitura volta a ser uma estimativa.')
}
eventos.skin = (e) => {
  if (painel.qual !== 'pele') return
  const denovo = ['Ler de novo', () => abrePele()]
  if (e.error) {
    diz(e.error)
    botoes(null, ['Ler a pele', lePele])
    return ligaVivo()
  }
  const im = $('#cena-vivo')
  im.onload = () => mostraNaCena(im)
  im.src = `vivo/${e.n}`
  $('#cena').classList.add('lida')
  $('#cena').style.setProperty('--ar', 16 / 9)
  Object.assign($('#rosto').style, { left: pct(e.x), top: pct(e.y), width: pct(e.r * 2) })

  const c = st.camera
  if (!c?.kelvinMode) return abrePele()
  // Sem conhecer a pessoa, a leitura mistura a cor da luz com a da pele dela: corrige só uma parte.
  const conhece = pele.linha !== null
  const passos = arredGm(e.steps * (conhece ? 1 : 0.6))
  const novo = arredGm(c.gm + passos)
  const cor = passos > 0 ? 'magenta' : 'verde'
  const onde = e.face ? '' : ' Não vi um rosto, então li o círculo do meio.'
  const guarda = [
    'Já está certa: guardar a cor desta pessoa',
    () => {
      pele.linha = e.angle
      guardar('pele', e.angle)
      Native.tap(true)
      diz('Cor guardada. Nas próximas cenas, leia a pele e o app deixa esta pessoa com a mesma cor.')
      botoes(denovo, ['Pronto', fechaPainel])
    },
  ]
  if (Math.abs(e.steps) > 4.8) {
    diz(`A pele está muito longe da cor esperada, longe demais para acertar só pelo rosto. Meça a luz e tente de novo.${onde}`)
    return botoes(denovo, ['Medir a luz', fechaPainel], guarda)
  }
  if (Math.abs(passos) < (conhece ? 0.5 : 1)) {
    diz((conhece ? 'A pele está igual à cor guardada.' : 'A pele está no ponto. Não mexeria no balanço.') + onde)
    return botoes(denovo, ['Pronto', fechaPainel], conhece ? null : guarda)
  }
  if (novo === c.gm) {
    diz(`A pele ainda puxa para o ${cor}, mas o G-M da câmera já está no limite.`)
    return botoes(denovo, ['Pronto', fechaPainel])
  }
  diz(
    `A pele puxa para o ${cor}. Sugiro G-M ${fmtGm(novo)} no lugar de ${fmtGm(c.gm)}.` +
      (conhece ? '' : ' É uma estimativa: maquiagem, bronzeado e luz colorida enganam. Confira na tela da câmera.') + onde,
  )
  botoes(denovo, [`Aplicar ${fmtGm(novo)}`, () => aplicaPele(c.k, novo, c.gm)], conhece ? null : guarda)
}
function aplicaPele(k, gm, antes) {
  botoes(null, ['Aplicando', null])
  enviar(k, gm, (e) => {
    if (!e.error && st.res && !st.res.fixo) {
      Object.assign(st.res, { k: e.k, gm: e.gm, envio: 'ok', lembrado: false })
      pintaResultado()
    }
    if (painel.qual !== 'pele') return
    ligaVivo()
    if (e.error) {
      diz(e.error)
      return botoes(null, ['Tentar de novo', () => aplicaPele(k, gm, antes)])
    }
    Native.tap(true)
    diz(`Aplicado: ${fmtK(e.k)} K e G-M ${fmtGm(e.gm)}.`)
    botoes(['Ler de novo', lePele], ['Pronto', fechaPainel], antes === e.gm ? null : [`Voltar para G-M ${fmtGm(antes)}`, () => aplicaPele(k, antes, antes)])
  })
}

// ---- antes de gravar ----
function linha(nome, s, valor, dica) {
  let li = $(`#conferencia [data-nome="${nome}"]`)
  if (!li) {
    li = document.createElement('li')
    li.dataset.nome = nome
    li.innerHTML = '<i><svg><use/></svg></i><span><b></b><em></em></span><strong></strong>'
    li.querySelector('b').textContent = nome
    $('#conferencia').append(li)
  }
  li.dataset.s = s
  li.querySelector('use').setAttribute('href', { ok: '#i-ok', atento: '#i-aviso', nao: '#i-menos', espera: '#i-de-novo' }[s])
  li.querySelector('strong').textContent = valor
  li.querySelector('em').textContent = dica || ''
}
function resumo() {
  const l = [...$('#conferencia').children].map((x) => x.dataset.s)
  const n = l.filter((s) => s === 'atento').length
  if (l.includes('espera')) return diz('Abrindo o cartão para ver o espaço. Espere um instante para gravar.')
  diz(n ? `${plural(n, 'ponto pede', 'pontos pedem')} atenção antes de gravar.` : 'Tudo certo. Pode gravar.')
  botoes(['Conferir de novo', () => abrePainel('conferir')], ['Pronto', fechaPainel])
}
const fmtTempo = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)} min`)
function idade(t) {
  const m = Math.round((Date.now() - t) / 60000)
  return m < 2 ? 'agora há pouco' : m < 60 ? `há ${m} min` : m < 48 * 60 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} dias`
}
function abreConferir() {
  diz('Perguntando à ZV-E10.')
  Native.status()
}
eventos.status = (e) => {
  if (painel.qual !== 'conferir') return
  if (e.error) {
    $('#cena p').textContent = ''
    diz(e.error)
    return botoes(null, ['Tentar de novo', () => abrePainel('conferir')])
  }
  if (e.recording) linha('Gravação', 'atento', 'Gravando', 'A câmera já está gravando agora.')
  if (e.battery < 0) linha('Bateria', 'nao', '–', 'Veja na câmera: ela não informa por aqui.')
  else linha('Bateria', e.battery > 25 ? 'ok' : 'atento', `${e.battery}%`, e.battery > 25 ? '' : 'Troque ou carregue antes.')
  if (e.seconds > 0 && e.seconds < 864e3) linha('Cartão', e.seconds > 900 ? 'ok' : 'atento', fmtTempo(e.seconds), 'de gravação, no formato atual')
  else if (e.recording) linha('Cartão', 'nao', '–', 'Só dá para ver com a gravação parada.')
  else linha('Cartão', 'espera', '', 'Abrindo')

  const u = st.historico.findLast((h) => h.k === e.k && h.gm === e.gm)
  if (!e.kelvinMode) linha('Balanço', 'atento', 'Outro modo', 'Não está em Kelvin. Meça a luz para fixar a cor.')
  else {
    const velho = u && Date.now() - u.t > 3 * 3600e3
    linha('Balanço', velho ? 'atento' : 'ok', `${fmtK(e.k)} K${e.gm ? `, ${fmtGm(e.gm)}` : ''}`, u ? `Ajustado ${idade(u.t)}.${velho ? ' A luz pode ter mudado.' : ''}` : '')
  }
  if (e.top > 0) {
    // A lâmpada na rede de 60 Hz pisca 120 vezes por segundo: o obturador precisa pegar piscadas inteiras.
    const piscadas = (e.top / e.bottom) * 120
    const bom = Math.round(piscadas) >= 1 && Math.abs(piscadas - Math.round(piscadas)) < 0.06
    const v = e.bottom === 10 && e.top !== 1 ? `${String(e.top / 10).replace('.', ',')} s` : `1/${Math.round(e.bottom / e.top)}`
    linha('Obturador', bom ? 'ok' : 'atento', v, bom ? 'Não pisca com lâmpada.' : 'Pode piscar com lâmpada. Com 1/60 ou 1/120 não pisca; no sol, tanto faz.')
  }
  if (e.heat > 0) linha('Temperatura', 'atento', 'Quente', 'A câmera avisou que está esquentando.')
  if (!e.n) {
    $('#cena p').textContent = 'Sem imagem ao vivo agora'
    return resumo()
  }
  const im = $('#cena-vivo')
  im.onload = () => {
    mostraNaCena(im)
    const x = exposicao(pontos(im, 160))
    if (x.claro > 0.05) linha('Exposição', 'atento', 'Estourada', `${pct(x.claro)} da imagem ficou branca, sem detalhe.`)
    else if (x.escuro > 0.45) linha('Exposição', 'atento', 'Escura', `${pct(x.escuro)} da imagem está preta.`)
    else linha('Exposição', 'ok', 'Boa', x.claro > 0.005 ? `Só ${pct(Math.max(0.01, x.claro))} estourado.` : 'Nada estourado.')
    resumo()
  }
  im.src = `vivo/${e.n}`
}
eventos.space = ({ free }) => {
  if (painel.qual !== 'conferir') return
  if (free < 0) linha('Cartão', 'nao', '–', 'Não consegui ver o espaço agora.')
  else {
    const min = Math.floor(free / 12.5e6 / 60) // 100 Mbps, o 4K da ZV-E10
    linha('Cartão', min >= 15 ? 'ok' : 'atento', `${fmtTam(free)} livres`, `Uns ${fmtTempo(min * 60)} em 4K de 100 Mbps.`)
  }
  resumo()
}

// ---- fantasma ----
const fantasma = Object.assign({ tem: false, vivo: false, video: false, fim: true, volta: 0, forca: 45 }, ler('fantasma', {}))
fantasma.video = false // o app não guarda o vídeo, só o quadro
function abreFantasma() {
  botoes(['Do celular', () => Native.pick('fantasma')], ['Congelar agora', congela], ['Girar, para gravar em pé', gira])
  pintaFantasma()
  ligaVivo()
}
function congela() {
  if ($('#cena').classList.contains('pronta')) Native.freeze()
}
function gira() {
  fantasma.volta = { 0: 1, 1: 3, 3: 0 }[fantasma.volta]
  guardar('fantasma', fantasma)
  pintaFantasma()
  if ($('#cena-vivo').naturalWidth) mostraNaCena($('#cena-vivo'))
}
function pintaFantasma() {
  const f = $('#cena-fantasma')
  $('#cena-vivo').className = `v${fantasma.volta}`
  f.hidden = !fantasma.tem
  if (fantasma.tem) {
    const url = `escolhida/fantasma?${(fantasma.n ||= Date.now())}`
    if (f.getAttribute('src') !== url) f.src = url
  }
  // O quadro congelado da própria câmera gira junto com ela; o do celular já vem de pé.
  f.className = fantasma.vivo ? `v${fantasma.volta}` : 'v0'
  f.style.opacity = fantasma.forca / 100
  $('#forca').value = fantasma.forca
  $('#fantasma-ajustes').hidden = !fantasma.tem
  $('#ponta').hidden = !fantasma.video
  for (const b of $('#ponta').querySelectorAll('button')) b.setAttribute('aria-pressed', (b.dataset.ponta === 'fim') === fantasma.fim)
  pilula('#ponta', fantasma.fim ? 1 : 0)
  diz(fantasma.tem ? 'Mexa a ZV-E10 até a cena encaixar no fantasma.' : 'Congele a cena de agora ou escolha uma foto ou um vídeo do celular. Ela fica transparente por cima da imagem ao vivo.')
}
$('#forca').oninput = (e) => {
  fantasma.forca = +e.target.value
  $('#cena-fantasma').style.opacity = fantasma.forca / 100
}
$('#forca').onchange = () => guardar('fantasma', fantasma)
$('#ponta').onclick = (e) => {
  const b = e.target.closest('[data-ponta]')
  if (b) Native.ghostEnd(b.dataset.ponta === 'fim')
}

// ---- clima de um print ----
function abreReels() {
  $('#cena p').textContent = 'Tire um print do vídeo que você gostou'
  diz('O app lê a cor geral da imagem e cria um clima com ela, para somar à luz que você medir.')
  botoes(null, ['Escolher o print', () => Native.pick('clima')])
}
async function leReels() {
  const im = $('#cena-vivo')
  im.src = `escolhida/clima?${Date.now()}`
  try {
    await im.decode()
  } catch {
    return diz('Não consegui abrir essa imagem.')
  }
  if (painel.qual !== 'reels') return
  mostraNaCena(im)
  const outro = ['Escolher outro', () => Native.pick('clima')]
  // Num print em pé, embaixo ficam a legenda e os botões do aplicativo.
  const emPe = im.naturalHeight / im.naturalWidth > 1.7
  const clima = climaDoPrint(pontos(im, 120, emPe ? [0.03, 0.12, 0.85, 0.78] : [0.02, 0.02, 0.98, 0.98]))
  if (!clima) {
    diz('A imagem é escura ou colorida demais para ler um tom. Tente outro momento do vídeo.')
    return botoes(null, outro)
  }
  const nada = descreve(clima) === descreve(CLIMAS[0])
  diz(nada ? 'Essa imagem está com a cor neutra: o clima Neutro já faz isso.' : `O tom é ${descreve(clima)}. Se a cena for quase toda de uma cor, como madeira, o clima sai exagerado.`)
  botoes(outro, nada ? ['Pronto', fechaPainel] : ['Salvar clima', () => abreFolha(null, clima)])
}

eventos.picked = ({ what, error, video, end, live }) => {
  if (what === 'clima') {
    if (painel.qual !== 'reels') return
    return error ? diz(error) : leReels()
  }
  if (!error) {
    Object.assign(fantasma, { tem: true, vivo: !!live, video: !!video, fim: !!end, n: Date.now() })
    guardar('fantasma', fantasma)
  }
  if (painel.qual !== 'fantasma') return
  pintaFantasma()
  if (error) diz(error)
}

// ---- mapa da luz ----
const mapa = { on: false, areas: [], relogio: 0 }
const COLUNAS = 3
function abreMapa() {
  mapa.on = true
  mapa.areas = []
  mapa.vazios = 0
  document.body.classList.add('mapeando')
  $('#mapa').hidden = false
  $('#mapa p').textContent = 'Lendo a luz de cada parte da cena.'
  $('#areas').replaceChildren()
  pedeMapa()
}
function fechaMapa() {
  mapa.on = false
  clearTimeout(mapa.relogio)
  document.body.classList.remove('mapeando')
  $('#mapa').hidden = true
}
function pedeMapa() {
  clearTimeout(mapa.relogio)
  if (!mapa.on) return
  const r = $('#areas').getBoundingClientRect()
  mapa.linhas = r.height > 300 ? 4 : 3
  Native.map(COLUNAS, mapa.linhas, r.top / innerHeight, r.bottom / innerHeight)
  mapa.relogio = setTimeout(pedeMapa, 900)
}
eventos.map = ({ cells }) => {
  if (!mapa.on) return
  if (!cells.length) {
    if (++mapa.vazios > 5) poe('#mapa p', 'Este celular não está informando a cor da imagem, e sem ela não dá para separar as luzes.')
    return
  }
  const antes = mapa.areas.length === cells.length ? mapa.areas : []
  mapa.areas = cells.map((c, i) => {
    if (!c) return null
    const n = neutro(c.k, c.gm)
    const a = antes[i]
    return a ? { mired: mistura(a.mired, n.mired, 0.5), gm: mistura(a.gm, n.gm, 0.5) } : n
  })
  const { texto, fora } = leMapa(mapa.areas)
  poe('#mapa p', texto)
  const cara = JSON.stringify([fora, mapa.areas.map((a) => a && Math.round(1e4 / a.mired))])
  if (cara === mapa.cara && $('#areas').firstChild) return
  mapa.cara = cara
  $('#areas').replaceChildren(
    ...mapa.areas.map((a, i) => {
      const d = document.createElement('div')
      if (!a) return d
      const k = 1e6 / a.mired
      d.innerHTML = '<span><i></i></span>'
      d.firstChild.firstChild.style.background = corDaLuz(k)
      d.firstChild.append(`${fmtK(Math.round(k / 100) * 100)} K`)
      d.classList.toggle('fora', fora.includes(i))
      return d
    }),
  )
}
/** O que dizer do mapa: qual área destoa e o que fazer. */
function leMapa(areas) {
  const v = areas.map((a, i) => [i, a?.mired]).filter((x) => x[1])
  if (v.length < 3) return { texto: 'Está escuro ou colorido demais para separar as luzes. Inclua parede, teto ou roupa clara na imagem.', fora: [] }
  const m = meio(v.map((x) => x[1]))
  const longe = v.filter((x) => Math.abs(x[1] - m) > 40)
  const k = (l) => `${fmtK(Math.round(1e4 / meio(l.map((x) => x[1]))) * 100)}\u00a0K`
  if (!longe.length) return { texto: `A luz está igual na cena toda, perto de ${k(v)}. Pode medir.`, fora: [] }
  // Se houver dos dois lados, fala do lado que mais destoa.
  const pior = longe.reduce((a, b) => (Math.abs(b[1] - m) > Math.abs(a[1] - m) ? b : a))
  const quente = pior[1] > m
  const grupo = longe.filter((x) => x[1] > m === quente)
  const resto = v.filter((x) => !grupo.includes(x))
  // Duas áreas separadas são duas luzes: fala do lugar da que mais destoa, não do meio entre elas.
  const col = (a) => a[0] % COLUNAS
  const lin = (a) => Math.floor(a[0] / COLUNAS)
  const parte = [pior]
  for (const a of parte) parte.push(...grupo.filter((b) => !parte.includes(b) && Math.abs(col(a) - col(b)) < 2 && Math.abs(lin(a) - lin(b)) < 2))
  const linhas = areas.length / COLUNAS
  const y = parte.reduce((s, a) => s + lin(a), 0) / parte.length / (linhas - 1)
  const x = parte.reduce((s, a) => s + col(a), 0) / parte.length / (COLUNAS - 1)
  const alto = y < 0.34 ? 'em cima' : y > 0.66 ? 'embaixo' : ''
  const lado = x < 0.34 ? 'à esquerda' : x > 0.66 ? 'à direita' : alto ? '' : 'no meio'
  return {
    texto: `A luz ${[alto, lado].filter(Boolean).join(' ')} é mais ${quente ? 'amarelada' : 'azulada'}: ${k(parte)}, contra ${k(resto)} no resto.${parte.length < grupo.length ? ' Há outro ponto assim, também em laranja.' : ''} Apague uma das duas ou deixe as lâmpadas iguais.`,
    fora: grupo.map((g) => g[0]),
  }
}

// ---- vigia da luz ----
const vigia = { on: false, base: null, media: null, inicio: 0, desde: 0, alerta: false, espera: 8000 }
function abreVigia() {
  Object.assign(vigia, { on: true, base: null, media: null, inicio: Date.now(), desde: 0, alerta: false })
  if (st.res) $('#de-novo').click()
  $('#vigia').hidden = false
  Native.dim(true)
  pintaVigia()
}
function fechaVigia() {
  vigia.on = false
  $('#vigia').hidden = true
  Native.dim(false)
}
const kDe = (v) => corrige(1e6 / v.mired, v.gm, CLIMAS[0])
function olhaLuz(e) {
  if (!vigia.on || !e.settled) return
  const agora = Date.now()
  const m = 1e6 / e.k
  vigia.media = vigia.media ? { mired: mistura(vigia.media.mired, m, 0.06), gm: mistura(vigia.media.gm, e.gm, 0.06) } : { mired: m, gm: e.gm }
  if (!vigia.base && agora - vigia.inicio > vigia.espera / 4) vigia.base = { ...vigia.media }
  if (vigia.base) {
    const mudou = Math.abs(vigia.media.mired - vigia.base.mired) > 15 || Math.abs(vigia.media.gm - vigia.base.gm) > 1
    if (!mudou) {
      vigia.desde = 0
      vigia.alerta = false // a nuvem passou
    } else {
      vigia.desde ||= agora
      if (!vigia.alerta && agora - vigia.desde > vigia.espera) {
        vigia.alerta = true
        Native.dim(false)
        Native.buzz()
      }
    }
  }
  pintaVigia()
}
function pintaVigia() {
  const { base, media, alerta } = vigia
  $('#vigia').classList.toggle('alerta', alerta)
  poe('#vigia h2', alerta ? 'A luz mudou' : 'De olho na luz')
  poe('#vigia b', media ? fmtK(kDe(media).k) : '– – –')
  if (alerta) {
    const a = kDe(base)
    const b = kDe(media)
    const d = media.mired - base.mired
    poe('#vigia p', `Era ${fmtK(a.k)} K${a.gm ? ` e ${fmtGm(a.gm)}` : ''}. Agora é ${fmtK(b.k)} K${b.gm ? ` e ${fmtGm(b.gm)}` : ''}${Math.abs(d) > 15 ? `, mais ${d > 0 ? 'amarelada' : 'azulada'}` : ''}. Atualize entre um take e outro: no meio da gravação a mudança aparece no vídeo.`)
  } else poe('#vigia p', 'Deixe o celular parado, com a câmera de trás virada para a cena. Se a luz mudar, ele vibra.')
  $('#vigia .acoes').hidden = !alerta
}
$('#vigia-fim').onclick = fechaVigia
$('#vigia-nao').onclick = $('#vigia-sim').onclick = (e) => {
  const v = vigia.media
  Object.assign(vigia, { base: { ...v }, desde: 0, alerta: false })
  if (e.currentTarget.id === 'vigia-sim') {
    fechaVigia()
    const k = 1e6 / v.mired
    st.res = { ...corrige(k, v.gm), brutoK: k, brutoGm: v.gm, estavel: true, envio: 'fora' }
    return enviarResultado()
  }
  Native.dim(true)
  pintaVigia()
}

// ---- comparar cor dos vídeos do dia ----
const fiscal = { dia: '', faltam: new Set(), tons: new Map(), notas: new Map() }
const videosDo = (dia) => [...fo.itens.values()].filter((i) => i.kind === 'video' && i.date.startsWith(dia))
function comparaCor(dia) {
  Object.assign(fiscal, { dia, tons: new Map() })
  fiscal.notas.clear()
  fiscal.faltam = new Set(videosDo(dia).filter((i) => i.mini !== 'nao').map((i) => i.id))
  for (const c of fo.celulas.values()) if (c.classList.contains('torta')) pintaMini(c)
  for (const id of fiscal.faltam) if (fo.itens.get(id).mini === 'ok') leTom(id)
  pintaFiscal()
  pedeMinis()
}
async function leTom(id) {
  const i = fo.itens.get(id)
  const dia = fiscal.dia
  let t = null
  try {
    if (i.mini === 'ok') t = tomDe(pontos(await abreImagem(miniatura(i)), 80))
  } catch {
    // miniatura ruim: fica de fora
  }
  if (fiscal.dia !== dia || !fiscal.faltam.delete(id)) return
  if (t) fiscal.tons.set(id, t)
  if (!fiscal.faltam.size) julgaCor()
  pintaFiscal()
}
function julgaCor() {
  const t = [...fiscal.tons.values()]
  if (t.length < 3) return
  const m = meio(t.map((x) => x.mired))
  const g = meio(t.map((x) => x.gm))
  for (const [id, x] of fiscal.tons) {
    const dm = x.mired - m
    const dg = x.gm - g
    const n = []
    if (Math.abs(dg) > 2) n.push(dg > 0 ? 'mais verde' : 'mais magenta')
    if (Math.abs(dm) > 40) n.push(dm < 0 ? 'mais quente' : 'mais frio')
    if (n.length) fiscal.notas.set(id, n.join(' e '))
  }
  for (const id of fiscal.notas.keys()) {
    const c = fo.celulas.get(id)
    if (c) pintaMini(c)
  }
}
function pintaFiscal() {
  for (const p of document.querySelectorAll('#galeria .fiscal')) p.remove()
  const s = fiscal.dia && $(`#galeria [data-dia="${fiscal.dia}"]`)
  if (!s) return
  const p = document.createElement('p')
  p.className = 'fiscal'
  p.setAttribute('role', 'status')
  const n = fiscal.notas.size
  const total = fiscal.tons.size
  p.textContent = fiscal.faltam.size
    ? `Comparando a cor: ${total} de ${total + fiscal.faltam.size}`
    : total < 3
      ? 'Precisa de pelo menos 3 vídeos com miniatura para comparar.'
      : !n
        ? `Os ${total} vídeos estão com a cor parecida.`
        : `${plural(n, 'vídeo foge', 'vídeos fogem')} da cor dos outros: ${[...fiscal.notas].slice(0, 3).map(([id, t]) => `${fo.itens.get(id).name.replace(/\.\w+$/, '')} ${t}`).join(', ')}${n > 3 ? ' e mais' : ''}. Pode ser a cena; abra para conferir.`
  s.firstChild.after(p)
}

// ---- toques ----
const fechaFerramentas = () => ($('#ferramentas').hidden = true)
for (const b of document.querySelectorAll('[data-ferramentas]')) b.onclick = () => ($('#ferramentas').hidden = false)
$('#ferramentas').onclick = (e) => {
  const b = e.target.closest('[data-abre]')
  if (!b && e.target.id !== 'ferramentas') return
  fechaFerramentas()
  if (!b) return
  if (b.dataset.abre === 'mapa') {
    if (st.res) $('#de-novo').click()
    abreMapa()
  } else if (b.dataset.abre === 'vigia') abreVigia()
  else abrePainel(b.dataset.abre)
}
$('#painel-fechar').onclick = fechaPainel
$('#mapa button').onclick = fechaMapa

/** Fecha o que estiver aberto por cima; devolve false se não havia nada. */
function fechaFerramenta() {
  if (!$('#ferramentas').hidden) fechaFerramentas()
  else if (painel.qual) fechaPainel()
  else if (vigia.on) fechaVigia()
  else if (mapa.on) fechaMapa()
  else return false
  return true
}

comeca()
