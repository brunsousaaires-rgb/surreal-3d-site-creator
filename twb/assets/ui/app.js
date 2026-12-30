'use strict'
// Interface do TWB. O lado nativo (MainActivity) oferece `Native` e manda eventos por TWB.on().

const $ = (s) => document.querySelector(s)
const K_MIN = 2500
const K_MAX = 9900
const GM_MAX = 7

const ler = (key, padrao) => {
  try {
    return JSON.parse(Native.load(key)) ?? padrao
  } catch {
    return padrao
  }
}
const guardar = (key, v) => Native.save(key, JSON.stringify(v))

const st = {
  tab: 'medir',
  link: 'off',
  modelo: '',
  camera: null, // o que a ZV-E10 tem agora
  salvos: ler('salvos', []),
  /** Diferença entre este celular e a ZV-E10, ensinada pela pessoa. */
  correcao: ler('correcao', { mired: 0, gm: 0 }),
  /** A correção veio da calibração com a folha branca (e não de um ajuste à mão). */
  calibrado: ler('calibrado', false),
  calibrando: '', // mirar: esperando medir a folha; indo: a câmera está procurando o branco
  res: null,
  medindo: false,
  /** O clima escolhido (id) e os que a pessoa criou. */
  clima: ler('clima', 'neutro'),
  climas: ler('climas', []),
  /** Que balanço a câmera tinha e desde quando: [{t, k, gm, salto}]. k 0 = automático ou outro modo. */
  historico: ler('historico', []),
  /** Instantes em que a pessoa tocou em "Take bom". */
  marcas: ler('marcas', []),
  /** Estrelas dadas ou tiradas à mão, por nome e data do arquivo. */
  estrelas: ler('estrelas', {}),
  proximoId: 1,
  pedidos: new Map(),
}

// ---- contas ----
const limita = (v, a, b) => Math.min(b, Math.max(a, v))
const arredK = (k) => limita(Math.round(k / 100) * 100, K_MIN, K_MAX)
const arredGm = (g) => limita(Math.round(g * 2) / 2, -GM_MAX, GM_MAX) || 0
/** Do que o celular mediu ao balanço que deixa o branco neutro na câmera, com o clima por cima. */
const neutro = (k, gm) => ({ mired: 1e6 / k + st.correcao.mired, gm: gm + st.correcao.gm })
function corrige(k, gm, c = climaAtual()) {
  const n = neutro(k, gm)
  return { k: arredK(1e6 / Math.max(50, n.mired + c.mired)), gm: arredGm(n.gm + c.gm) }
}
const fmtK = (k) => String(Math.round(k)).replace(/\B(?=(\d{3})+$)/g, '.')
const fmtGm = (g) => (g ? (g > 0 ? 'G' : 'M') + String(Math.abs(g)).replace('.', ',') : '0')

/** Cor aproximada da luz, para a bolinha da lista. */
function corDaLuz(k) {
  const t = k / 100
  const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04
  return `rgb(${[r, g, b].map((v) => Math.round(limita(v, 0, 255))).join(' ')})`
}

// ---- climas ----
/**
 * Um clima é uma diferença em relação ao neutro, em mired (onde a mesma diferença parece igual em
 * qualquer luz) e em casas de G-M. Kelvin maior na câmera (mired menor) deixa a imagem mais quente.
 */
const CLIMAS = [
  { id: 'neutro', nome: 'Neutro', mired: 0, gm: 0 },
  { id: 'quentinho', nome: 'Quentinho', mired: -22, gm: 0 },
  { id: 'dourado', nome: 'Fim de tarde', mired: -48, gm: 0 },
  { id: 'frio', nome: 'Friozinho', mired: 22, gm: 0 },
  { id: 'noite', nome: 'Noite fria', mired: 52, gm: 0 },
]
const todosClimas = () => [...CLIMAS, ...st.climas]
function climaAtual() {
  return todosClimas().find((c) => c.id === st.clima) || CLIMAS[0]
}
/** A cor que o clima dá a um branco, para a bolinha. */
function corDoClima(c) {
  const quente = -c.mired * 0.0045
  const verde = c.gm * 0.028
  const v = [quente / 2 - verde / 3, (verde * 2) / 3, -quente / 2 - verde / 3].map((x) => Math.exp(x * 5)) // exagerada, para se ver
  const m = Math.max(...v)
  return `rgb(${v.map((x) => Math.round((255 * x) / m)).join(' ')})`
}
function descreve(c) {
  const f = Math.abs(c.mired)
  const quanto = f < 4 ? '' : f < 15 ? 'um pouco mais ' : f < 40 ? 'mais ' : 'bem mais '
  const gm = arredGm(c.gm)
  return [quanto && quanto + (c.mired < 0 ? 'quente' : 'frio'), gm && `puxado para o ${gm > 0 ? 'verde' : 'magenta'} (${fmtGm(gm)})`].filter(Boolean).join(', ') || 'igual ao neutro'
}
function pintaClimas() {
  for (const d of document.querySelectorAll('.climas')) {
    d.replaceChildren(
      ...todosClimas().map((c) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.clima = c.id
        b.setAttribute('aria-pressed', c.id === climaAtual().id)
        const i = document.createElement('i')
        i.style.background = corDoClima(c)
        b.append(i, c.nome)
        return b
      }),
    )
  }
  // na calibração e no balanço repetido de um vídeo, o clima não entra
  $('#ao-vivo .climas').hidden = !!st.calibrando
  $('#resultado .climas').hidden = !!st.res?.fixo
}
function escolheClima(id) {
  st.clima = id
  guardar('clima', id)
  pintaClimas()
  if (st.vivo) eventos.live(st.vivo)
  const r = st.res
  if (!r || r.fixo) return
  Object.assign(r, corrige(r.brutoK, r.brutoGm), { lembrado: false, folha: false })
  if (st.link === 'on') r.envio = 'indo'
  Native.tap(false)
  pintaResultado()
  clearTimeout(atraso)
  atraso = setTimeout(enviarResultado, 350)
}

// ---- envio para a câmera ----
function enviar(k, gm, aoFim) {
  const id = st.proximoId++
  st.pedidos.set(id, aoFim)
  Native.apply(id, k, gm)
}

function enviarResultado() {
  const r = st.res
  if (!r) return
  if (st.link !== 'on') {
    r.envio = 'fora'
    return pintaResultado()
  }
  r.envio = 'indo'
  st.emUso = null
  const { k, gm } = r
  pintaResultado()
  enviar(k, gm, (e) => {
    if (st.res !== r || r.k !== k || r.gm !== gm) return // já mudou: vale o envio mais novo
    r.envio = e.error ? 'erro' : 'ok'
    r.erro = e.error || ''
    r.alerta = e.warning || ''
    if (!e.error) Native.tap(true)
    pintaResultado()
  })
}

// ---- medir ----
function pintaResultado() {
  const r = st.res
  $('#resultado').hidden = !r
  $('#ao-vivo').hidden = !!r
  document.body.classList.toggle('com-resultado', !!r)
  pintaGuia()
  if (!r) return
  $('#res-k').textContent = fmtK(r.k)
  $('#res-gm').textContent = fmtGm(r.gm)
  $('#bolinha').style.transform = `translateY(${(-r.gm / GM_MAX) * ($('.cores').clientHeight / 2)}px)`
  const nome = st.modelo || 'ZV-E10'
  const envio = {
    fora: ['fora', 'i-enviar', st.link === 'on' ? `Enviar para a ${nome}` : 'Conectar a câmera para enviar'],
    indo: ['indo', '', `Enviando para a ${nome}`],
    ok: ['ok', 'i-ok', `Aplicado na ${nome}`],
    erro: ['erro', 'i-aviso', 'Não aplicou. Tocar para tentar de novo'],
  }[r.envio]
  const b = $('#envio')
  b.dataset.s = envio[0]
  b.querySelector('use').setAttribute('href', envio[1] ? '#' + envio[1] : '')
  b.querySelector('span').textContent = envio[2]
  let nota = ''
  if (r.envio === 'erro') nota = r.erro
  else if (r.envio === 'ok' && r.alerta) nota = `O Kelvin entrou, o G-M não. ${r.alerta}`
  else if (r.envio === 'fora') nota = `Ou digite na câmera: ${fmtK(r.k)} K${r.gm ? ` e ${fmtGm(r.gm)}` : ''}.`
  else if (!r.estavel) nota = 'A luz não estabilizou. Se parecer errado, meça de novo.'
  else if (r.fixo) nota = `O mesmo balanço de ${r.fixo}.`
  else if (r.folha) nota = 'Calibrado: a folha ficou neutra na imagem da câmera. Vale para as próximas medições.'
  else if (climaAtual().id !== 'neutro') {
    const n = corrige(r.brutoK, r.brutoGm, CLIMAS[0])
    nota = `Clima “${climaAtual().nome}” sobre o neutro desta luz, que é ${fmtK(n.k)} K${n.gm ? ` e ${fmtGm(n.gm)}` : ''}.`
  } else if (r.envio === 'ok' && !st.calibrado) nota = 'Puxou para o verde ou o magenta? Calibre com a folha branca, na aba Câmera.'
  else nota = 'Ficou diferente na câmera? Ajuste no − e no +.'
  $('#res-nota').textContent = nota
  const auto = r.fixo ? r : corrige(r.brutoK, r.brutoGm)
  $('#lembrar').hidden = !!r.fixo || r.lembrado || (r.k === auto.k && r.gm === auto.gm)
}

function medir() {
  if (st.medindo || st.calibrando === 'indo') return
  st.medindo = true
  $('#disparo').setAttribute('aria-busy', 'true')
  Native.tap(true)
  Native.measure()
}

let atraso = 0
function ajusta(dk, dgm) {
  const r = st.res
  r.k = arredK(r.k + dk)
  r.gm = arredGm(r.gm + dgm)
  r.lembrado = r.folha = false
  if (st.link === 'on') r.envio = 'indo'
  Native.tap(false)
  pintaResultado()
  clearTimeout(atraso)
  atraso = setTimeout(enviarResultado, 350) // vários toques seguidos viram um envio só
}

// ---- take bom ----
let someToque = 0
function avisa(texto, desfaz) {
  $('#toque span').textContent = texto
  $('#toque button').hidden = !desfaz
  $('#toque button').onclick = () => {
    $('#toque').hidden = true
    desfaz()
  }
  $('#toque').hidden = false
  clearTimeout(someToque)
  someToque = setTimeout(() => ($('#toque').hidden = true), 5000)
}
/** Só guarda a hora: o vídeo é achado depois, quando a lista do cartão chegar. */
function marcaTake(b) {
  const agora = Date.now()
  st.marcas = [...st.marcas, agora].slice(-300)
  guardar('marcas', st.marcas)
  contaBons()
  b.classList.remove('foi')
  void b.offsetWidth // recomeça a animação
  b.classList.add('foi')
  Native.tap(true)
  avisa(`Take bom marcado às ${new Date(agora).toTimeString().slice(0, 5)}`, () => {
    st.marcas = st.marcas.filter((t) => t !== agora)
    guardar('marcas', st.marcas)
    b.classList.remove('foi')
    contaBons()
  })
}

/** O relógio da câmera, como vem na data do arquivo (AAAAMMDDTHHMMSS), em milissegundos. */
function quando(d) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?/.exec(d)
  return m ? new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6] || 0).getTime() : NaN
}
const FOLGA = 5000
const JANELA = 2 * 3600e3
/** Liga cada marca ao último vídeo gravado antes dela. Devolve se algo mudou. */
function contaBons() {
  const videos = [...fo.itens.values()].filter((i) => i.kind === 'video').map((i) => [quando(i.date), i]).filter((v) => v[0]).sort((a, b) => a[0] - b[0])
  const bons = new Set()
  fo.semPar = 0
  for (const t of st.marcas) {
    let a = 0
    let z = videos.length
    while (a < z) {
      const m = (a + z) >> 1
      if (videos[m][0] <= t + FOLGA) a = m + 1
      else z = m
    }
    const v = videos[a - 1]
    if (v && t - v[0] < JANELA) bons.add(v[1].id)
    else if (videos.length && t > videos[0][0]) fo.semPar++
  }
  for (const i of fo.itens.values()) {
    const e = st.estrelas[i.name + i.date]
    if (e === true) bons.add(i.id)
    else if (e === false) bons.delete(i.id)
  }
  const mudou = [...new Set([...bons, ...fo.bons])].filter((id) => bons.has(id) !== fo.bons.has(id))
  fo.bons = bons
  for (const id of mudou) {
    const c = fo.celulas.get(id)
    if (c) pintaMini(c)
  }
  return mudou.length > 0
}
function mudaEstrela(i) {
  st.estrelas[i.name + i.date] = !fo.bons.has(i.id)
  guardar('estrelas', st.estrelas)
  contaBons()
  Native.tap(true)
  pintaVisor()
  if (fo.tipo === 'bom') montaGaleria()
}

// ---- repetir a luz ----
function registra({ kelvinMode, k, gm }) {
  const v = kelvinMode ? { k, gm: gm ?? 0 } : { k: 0, gm: 0 }
  const u = st.historico.at(-1)
  const salto = st.recem // mudou enquanto o app estava longe: não se sabe quando
  st.recem = false
  if (u && u.k === v.k && u.gm === v.gm) return
  st.historico = [...st.historico, { t: Date.now(), ...v, salto }].slice(-600)
  guardar('historico', st.historico)
}
/** O balanço que a câmera tinha quando o arquivo foi gravado, ou null se o app não sabe. */
function luzDe(i) {
  const t = quando(i.date)
  const n = st.historico.findLastIndex((h) => h.t <= t)
  if (n < 0) return null
  return { ...st.historico[n], certo: !st.historico[n + 1]?.salto }
}
function repeteLuz(i) {
  const l = luzDe(i)
  fechaVisor()
  clearTimeout(atraso)
  st.res = { k: arredK(l.k), gm: arredGm(l.gm), brutoK: l.k, brutoGm: l.gm, fixo: i.name, estavel: true, envio: 'fora' }
  vai('medir')
  enviarResultado()
}

// ---- salvos ----
function pintaListaClimas() {
  $('#bloco-climas').hidden = !st.climas.length
  $('#lista-climas').replaceChildren(
    ...st.climas.map((c) => {
      const li = document.createElement('li')
      li.className = 'vidro'
      li.innerHTML =
        '<button type="button" class="usar"><i class="luz"></i><span><span class="nome"></span><span class="desc"></span></span></button>' +
        '<button type="button" class="lapis"><svg><use href="#i-editar"/></svg></button>'
      li.querySelector('.luz').style.background = corDoClima(c)
      li.querySelector('.nome').textContent = c.nome
      li.querySelector('.desc').textContent = descreve(c)
      li.querySelector('.lapis').setAttribute('aria-label', `Editar ${c.nome}`)
      li.querySelector('.lapis').onclick = () => abreFolha(c)
      li.querySelector('.usar').onclick = () => {
        vai('medir')
        escolheClima(c.id)
      }
      return li
    }),
  )
}
function pintaSalvos() {
  pintaListaClimas()
  const ul = $('#lista')
  ul.replaceChildren(
    ...st.salvos.map((s) => {
      const li = document.createElement('li')
      li.className = 'vidro'
      li.dataset.s = s.id === st.emUso?.id ? st.emUso.s : ''
      li.innerHTML =
        '<button type="button" class="usar"><i class="luz"></i><span><span class="nome"></span><span class="num"></span></span></button>' +
        '<button type="button" class="lapis"><svg><use href="#i-editar"/></svg></button>' +
        '<button type="button" class="estado"><svg><use/></svg></button>'
      li.querySelector('.luz').style.background = corDaLuz(s.k)
      li.querySelector('.nome').textContent = s.nome
      const num = li.querySelector('.num')
      num.textContent = `${fmtK(s.k)} K`
      const small = document.createElement('small')
      small.textContent = `G-M ${fmtGm(s.gm)}`
      num.append(small)
      li.querySelector('use:not([href])').setAttribute('href', li.dataset.s === 'ok' ? '#i-ok' : '#i-enviar')
      li.querySelector('.lapis').setAttribute('aria-label', `Editar ${s.nome}`)
      li.querySelector('.estado').setAttribute('aria-label', `Aplicar ${s.nome} na câmera`)
      li.querySelector('.lapis').onclick = () => abreFolha(s)
      li.querySelector('.usar').onclick = li.querySelector('.estado').onclick = () => usaSalvo(s)
      return li
    }),
  )
  $('#vazio').hidden = st.salvos.length + st.climas.length > 0
}

function usaSalvo(s) {
  if (st.link !== 'on') {
    vai('camera')
    $('#cam-msg').textContent = `Conecte a câmera para aplicar “${s.nome}”.`
    return
  }
  const uso = (st.emUso = { id: s.id, s: 'indo' })
  pintaSalvos()
  enviar(s.k, s.gm, (e) => {
    if (st.emUso !== uso) return
    uso.s = e.error ? '' : 'ok'
    pintaSalvos()
    if (e.error) recado(e.error)
    else Native.tap(true)
  })
}

let editando = null
const folha = { tipo: 'fixo', clima: null }
/** Quanto o resultado na tela se afasta do neutro desta luz. */
function diferenca(r) {
  const n = neutro(r.brutoK, r.brutoGm)
  const base = corrige(r.brutoK, r.brutoGm, CLIMAS[0])
  if (r.k === base.k && r.gm === base.gm) return { mired: 0, gm: 0 }
  return { mired: 1e6 / r.k - n.mired, gm: r.gm - n.gm }
}
function escolheFolha(tipo) {
  folha.tipo = tipo
  const v = editando || st.res
  $('#folha h2').textContent = `${editando ? 'Editar' : 'Salvar'} ${tipo === 'clima' ? 'clima' : 'balanço'}`
  $('#folha p').textContent = tipo === 'clima' ? `Vale em qualquer luz: ${descreve(folha.clima)}.` : `${fmtK(v.k)} K · G-M ${fmtGm(v.gm)}`
  $('#nome').placeholder = tipo === 'clima' ? 'Ex.: Café da manhã' : 'Ex.: Quadra, noite'
  for (const b of document.querySelectorAll('[data-folha]')) b.setAttribute('aria-pressed', b.dataset.folha === tipo)
  pilula('#folha-tipo', tipo === 'clima' ? 1 : 0)
}
/** @param novo um clima lido de uma imagem, que não veio do resultado na tela */
function abreFolha(salvo, novo) {
  editando = salvo
  const r = st.res
  const clima = novo || (salvo ? 'mired' in salvo && salvo : r.fixo ? null : diferenca(r))
  // Guardar o clima só faz sentido se o resultado estiver diferente do neutro.
  $('#folha-tipo').hidden = !!salvo || !!novo || !clima || descreve(clima) === descreve(CLIMAS[0])
  folha.clima = clima
  escolheFolha(novo || (salvo && clima) ? 'clima' : 'fixo')
  $('#nome').value = salvo ? salvo.nome : ''
  $('#folha-nao').textContent = salvo ? 'Excluir' : 'Cancelar'
  $('#folha').hidden = false
  $('#nome').focus()
}
const fechaFolha = () => {
  $('#nome').blur()
  $('#folha').hidden = true
}

function recado(texto) {
  $('#folha').hidden = true
  vai('camera')
  $('#cam-msg').textContent = texto
}

// ---- câmera ----
function pintaLink() {
  const s = st.link
  const nome = st.modelo || 'ZV-E10'
  $('#status').dataset.s = s
  $('#status span').textContent = { off: 'Conectar', wifi: 'Entrando no Wi-Fi', connecting: 'Conectando', on: nome }[s]
  $('#cam-estado').textContent = { off: 'desconectada', wifi: 'entrando no Wi-Fi', connecting: 'conectando', on: `${nome} conectada` }[s]
  $('#campo-senha').hidden = s !== 'off'
  $('#conectar span').textContent = { off: 'Conectar', on: 'Desconectar' }[s] || 'Cancelar'
  $('#conectar').classList.toggle('cheio', s === 'off')
  $('#conectar svg').style.display = s === 'on' ? '' : 'none'
  $('#soltar-nota').hidden = s !== 'on'
  $('#cam-estado').classList.toggle('acesa', s === 'on')
  pintaCamera()
  pintaCal()
}

/** A "Conexão com smartphone" serve para tudo; a aba só diz o que abrir primeiro. */
const conecta = (senha) => Native.connect(senha, st.tab === 'fotos')

function pintaCamera() {
  const c = st.camera
  $('#vivo-camera').textContent = st.link !== 'on' || !c ? '–' : c.kelvinMode ? `${fmtK(c.k)} K` : 'Outro modo'
}

// ---- calibração com a folha branca ----
function pintaCal() {
  $('#calibrar').hidden = st.link !== 'on'
  $('#calibrar').textContent = st.calibrado ? 'Calibrar de novo' : 'Calibrar'
  $('#cal-texto').textContent = st.calibrado
    ? 'Calibrado pela imagem da ZV-E10. Refaça se trocar de lente ou se a cor não bater numa luz muito diferente.'
    : st.link === 'on'
      ? 'Acerta o Kelvin e o G-M deste celular com a ZV-E10. Você só precisa de uma folha branca, na luz da cena.'
      : 'Conecte a câmera para acertar o Kelvin e o G-M com uma folha branca.'
}

function pintaGuia() {
  pintaClimas()
  $('#guia').hidden = !st.calibrando || !!st.res
  $('#guia p').textContent =
    st.calibrando === 'indo'
      ? 'Procurando o branco na ZV-E10. A cor da imagem dela vai mudar algumas vezes. Não mexa na câmera nem na folha.'
      : 'Deixe a folha branca no centro da imagem da ZV-E10. Depois encha a tela do celular com a mesma folha, sem fazer sombra, e toque no botão.'
  $('#guia button').hidden = st.calibrando === 'indo'
}

function fimCal() {
  st.calibrando = ''
  $('#disparo').removeAttribute('aria-busy')
  pintaGuia()
  pintaClimas()
}

function pintaCorrecao() {
  const { mired, gm } = st.correcao
  pintaCal()
  $('#cor').hidden = !mired && !gm
  const k = Math.round((1e6 / (1e6 / 5500 + mired) - 5500) / 10) * 10
  $('#cor-texto').textContent = `As medições saem com ${k < 0 ? '−' : '+'}${fmtK(Math.abs(k))} K (em 5.500 K) e G-M ${fmtGm(arredGm(gm))}, ${st.calibrado ? 'pela calibração' : 'como você ajustou'}.`
}

// ---- fotos e vídeos ----
const fo = {
  onde: 'camera',
  tipo: ler('tipo', ''),
  estado: '', // do cartão: opening, reading, done, refused, error
  msg: '',
  lidos: 0,
  total: 0,
  itens: new Map(), // na câmera, por id
  locais: new Map(), // no celular, por id
  baixados: new Map(), // nome e tamanho → id no celular
  escolhidos: new Set(),
  celulas: new Map(),
  visiveis: new Set(),
  indo: null, // transferência em curso
  fim: null, // resultado da última
  aberto: null,
  bons: new Set(), // takes bons, por id na câmera
  semPar: 0, // marcas que não acharam vídeo
}
/** O que a câmera lê primeiro: os takes bons são quase sempre vídeos. */
const queLer = () => (fo.tipo === 'bom' ? 'video' : fo.tipo)
const lista = () => (fo.onde === 'camera' ? fo.itens : fo.locais)
const chave = (i) => `${i.name.replace(/ \(\d+\)(?=\.\w+$)/, '')}/${i.size}`
/** Nomes e tamanhos dos takes bons que já vieram para o celular. */
const bonsBaixados = new Set(ler('bonsBaixados', []))
const ehBom = (i) => (i.local ? bonsBaixados.has(chave(i)) : fo.bons.has(i.id))
const noFiltro = (i) => (fo.tipo === 'bom' ? ehBom(i) : !fo.tipo || (i.kind === 'video') === (fo.tipo === 'video'))
const fmtTam = (b) => (b < 1e5 ? `${Math.ceil(b / 1e3)} KB` : b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : `${b < 1e7 ? (b / 1e6).toFixed(1).replace('.', ',') : Math.round(b / 1e6)} MB`)
const plural = (n, um, muitos) => `${fmtK(n)} ${n === 1 ? um : muitos}`
const soma = (ids) => ids.reduce((t, id) => t + (fo.itens.get(id)?.size || 0), 0)

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
function fmtDia(d) {
  if (!/^\d{8}/.test(d)) return 'Sem data'
  const ano = d.slice(0, 4)
  return `${+d.slice(6, 8)} ${MESES[d.slice(4, 6) - 1]}${ano === String(new Date().getFullYear()) ? '' : ` ${ano}`}`
}

function leCelular() {
  const dois = (n) => String(n).padStart(2, '0')
  fo.locais.clear()
  fo.baixados.clear()
  for (const i of JSON.parse(Native.album())) {
    const d = new Date(i.added * 1000)
    i.date = `${d.getFullYear()}${dois(d.getMonth() + 1)}${dois(d.getDate())}T${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}`
    i.local = true
    fo.locais.set(i.id, i)
    fo.baixados.set(chave(i), i.id)
  }
}

function abreFotos() {
  leCelular()
  if (st.link === 'on') Native.showCard(false)
  montaGaleria()
}

/** Endereço da miniatura, ou vazio enquanto não houver. */
function miniatura(i) {
  if (i.local) return `celular/${i.id}`
  if (i.mini === 'ok') return `camera/${i.id}?${encodeURIComponent(i.name + i.date)}`
  const local = fo.baixados.get(chave(i)) // vídeo sem miniatura na câmera: usa a do celular
  return local ? `celular/${local}` : ''
}

/** O cartão pode ter milhares de arquivos: cada quadradinho só ganha conteúdo quando chega perto da tela. */
const perto = new IntersectionObserver(
  (es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue
      perto.unobserve(e.target)
      preenche(e.target)
    }
  },
  { root: $('#fotos'), rootMargin: '900px 0px' },
)

const olho = new IntersectionObserver(
  (es) => {
    for (const e of es) {
      const id = e.target.item.id
      if (e.isIntersecting) fo.visiveis.add(id)
      else fo.visiveis.delete(id)
      if (e.isIntersecting) {
        preenche(e.target)
        pintaMini(e.target)
      }
    }
    pedeMinis()
  },
  { root: $('#fotos'), rootMargin: '700px 0px' }, // já busca as próximas, para a rolagem não alcançar
)

let espera = 0
function pedeMinis() {
  if (fo.onde !== 'camera') return
  clearTimeout(espera)
  espera = setTimeout(() => {
    const longe = (id) => {
      const r = fo.celulas.get(id)?.getBoundingClientRect()
      return r ? Math.max(0, -r.bottom, r.top - innerHeight) : 1e6
    }
    const ids = [...fo.visiveis]
      .filter((id) => fo.itens.has(id) && !fo.itens.get(id).mini)
      .map((id) => [longe(id), id])
      .sort((a, b) => a[0] - b[0]) // primeiro o que está na tela
      .map((x) => x[1])
    for (const id of fiscal.faltam) if (!fo.visiveis.has(id) && !fo.itens.get(id)?.mini) ids.push(id)
    if (ids.length) Native.thumbs(JSON.stringify(ids))
  }, 90)
}

function pintaMini(c) {
  if (!c.firstChild) return
  const i = c.item
  const url = miniatura(i)
  if (url && fo.visiveis.has(i.id) && c.url !== url) {
    c.url = url
    const im = c.querySelector('img')
    im.onload = () => c.classList.add('pronta')
    im.onerror = () => c.classList.remove('pronta')
    im.src = url
  }
  const tem = !i.local && fo.baixados.has(chave(i))
  const sim = fo.escolhidos.has(i.id)
  const bom = ehBom(i)
  const nota = fiscal.notas.get(i.id)
  c.classList.toggle('torta', !!nota)
  c.classList.toggle('baixada', tem)
  c.classList.toggle('boa', bom)
  c.classList.toggle('escolhida', sim)
  c.querySelector('.ver').setAttribute('aria-label', `${i.name}, ${{ foto: 'foto', raw: 'foto RAW', video: 'vídeo' }[i.kind]}, ${fmtTam(i.size)}${bom ? ', take bom' : ''}${nota ? `, ${nota} que os outros` : ''}${tem ? ', já no celular' : ''}`)
  c.querySelector('.marca')?.setAttribute('aria-pressed', sim)
}

function celula(i) {
  const c = document.createElement('div')
  c.className = 'mini'
  c.item = i
  fo.celulas.set(i.id, c)
  perto.observe(c)
  olho.observe(c)
  return c
}

function preenche(c) {
  if (c.firstChild) return
  const i = c.item
  c.innerHTML =
    `<button type="button" class="ver"><svg><use href="#i-${i.kind === 'video' ? 'video' : 'fotos'}"/></svg><img alt="" decoding="async"></button>` +
    `<small>${i.kind === 'video' ? '<svg><use href="#i-video"/></svg>Vídeo' : i.kind === 'raw' ? 'RAW' : ''}</small><svg class="bom"><use href="#i-estrela"/></svg><svg class="cor"><use href="#i-reels"/></svg>` +
    (i.local ? '' : '<svg class="tem"><use href="#i-ok"/></svg><button type="button" class="marca"><i><svg><use href="#i-ok"/></svg></i></button>')
  if (!i.local) c.querySelector('.marca').setAttribute('aria-label', `Escolher ${i.name}`)
  pintaMini(c)
}

/** Põe o arquivo no dia e na ordem certos (mais novo primeiro): a lista chega aos poucos e fora de ordem. */
function encaixa(i) {
  if (!noFiltro(i)) return
  const dia = i.date.slice(0, 8)
  const g = $('#galeria')
  // quase sempre entra no fim
  let s = g.lastChild?.dataset.dia === dia ? g.lastChild : [...g.children].find((x) => x.dataset.dia <= dia)
  if (s?.dataset.dia !== dia) {
    const novo = document.createElement('section')
    novo.dataset.dia = dia
    novo.innerHTML = `<header><h2>${fmtDia(dia)}</h2>${i.local ? '' : '<button type="button" data-compara hidden>Comparar cor</button><button type="button" data-escolhe-dia>Escolher o dia</button>'}</header><div class="minis"></div>`
    g.insertBefore(novo, s || null)
    s = novo
  }
  if (!i.local && i.kind === 'video' && (s.videos = (s.videos || 0) + 1) === 3) s.querySelector('[data-compara]').hidden = false
  const minis = s.lastChild
  const antes = (c) => c.item.date > i.date || (c.item.date === i.date && c.item.name > i.name)
  let c = minis.lastChild
  while (c && !antes(c)) c = c.previousSibling
  minis.insertBefore(celula(i), c ? c.nextSibling : minis.firstChild)
}

function montaGaleria() {
  olho.disconnect()
  perto.disconnect()
  fo.visiveis.clear()
  fo.celulas.clear()
  $('#galeria').replaceChildren()
  for (const i of [...lista().values()].sort((a, b) => (a.date < b.date ? 1 : -1))) encaixa(i)
  pintaFiscal()
  pintaFotos()
}

function pintaFotos() {
  const cam = fo.onde === 'camera'
  const ligada = st.link === 'on'
  for (const b of document.querySelectorAll('[data-onde]')) b.setAttribute('aria-pressed', b.dataset.onde === fo.onde)
  for (const b of document.querySelectorAll('[data-tipo]')) b.setAttribute('aria-pressed', b.dataset.tipo === fo.tipo)
  pilula('#onde', cam ? 0 : 1)
  pilula('.chips', ['', 'foto', 'video', 'bom'].indexOf(fo.tipo))
  $('#reler').hidden = !cam || !ligada || fo.estado !== 'done' || !!fo.indo
  const n = fo.tipo ? [...lista().values()].filter(noFiltro).length : lista().size
  const [um, muitos] = { '': ['arquivo', 'arquivos'], foto: ['foto', 'fotos'], video: ['vídeo', 'vídeos'], bom: ['take bom', 'takes bons'] }[fo.tipo]
  let estado = cam ? (ligada ? plural(n, `${um} no cartão`, `${muitos} no cartão`) : 'direto do cartão da ZV-E10') : plural(n, `${um} na pasta TWB da galeria`, `${muitos} na pasta TWB da galeria`)
  let aviso = ''
  let botao = ''
  if (!cam) {
    if (lista().size && !n && fo.tipo === 'bom') aviso = 'Nenhum take bom no celular ainda.'
    else if (!lista().size) aviso = 'Nada transferido ainda. O que você baixar da câmera aparece aqui e na galeria do celular.'
  } else if (st.link === 'wifi' || st.link === 'connecting') {
    estado = 'conectando'
  } else if (!ligada) {
    aviso = 'Conecte a ZV-E10 para ver as fotos e os vídeos do cartão.'
    botao = 'Conectar'
  } else if (fo.estado === 'opening') {
    estado = 'abrindo o cartão'
  } else if (fo.estado === 'reading') {
    estado = `lendo ${fo.tipo ? `${fo.tipo === 'foto' ? 'fotos' : 'vídeos'} primeiro` : 'o cartão'}: ${fmtK(fo.lidos)} de ${fmtK(fo.total)}`
  } else if (fo.estado === 'error') {
    aviso = fo.msg
    botao = 'Tentar de novo'
  } else if (fo.estado === 'refused' || !n) {
    if (fo.estado === 'done' && fo.tipo === 'bom')
      aviso = fo.semPar
        ? `${plural(fo.semPar, 'marca não achou', 'marcas não acharam')} o vídeo. Confira se a data e a hora da câmera estão iguais às do celular.`
        : 'Nenhum take bom ainda. Gravou e gostou? Toque em Take bom, na aba Medir. Dá também para abrir um arquivo e tocar na estrela.'
    else if (fo.estado === 'done') aviso = fo.tipo ? `Nenhum${fo.tipo === 'foto' ? 'a foto' : ' vídeo'} no cartão.` : 'O cartão está sem fotos e vídeos.'
    else {
      estado = 'cartão fechado'
      aviso = 'Nesta conexão a ZV-E10 não mostra o cartão. Nela, desligue o PC Remoto e ligue a Conexão com smartphone, que serve também para o balanço.'
      botao = 'Trocar a conexão'
    }
  }
  $('#fotos-estado').textContent = estado
  $('#fotos-aviso').hidden = !aviso
  $('#fotos-aviso p').textContent = aviso
  $('#fotos-aviso button').textContent = botao
  $('#fotos-aviso button').hidden = !botao
  pintaBarra()
}

/** No filtro dos takes bons, os que ainda não vieram baixam todos com um toque. */
const bonsParaBaixar = () =>
  fo.tipo === 'bom' && fo.onde === 'camera' && st.link === 'on' && fo.estado === 'done' ? [...fo.bons].filter((id) => !fo.baixados.has(chave(fo.itens.get(id)))) : []

function pintaBarra() {
  const { indo, fim } = fo
  const n = fo.escolhidos.size
  const bons = bonsParaBaixar()
  $('#barra').hidden = !indo && !fim && !n && !bons.length
  $('#barra').classList.toggle('indo', !!indo)
  $('#barra').classList.toggle('erro', !indo && !n && !!fim?.failed)
  if ($('#barra').hidden) return
  let t
  if (indo) {
    const i = fo.itens.get(indo.id)
    const v = indo.vel ? ` · ${indo.vel.toFixed(1).replace('.', ',')} MB/s` : ''
    t = [i ? `${indo.index + 1} de ${indo.count} · ${i.name}` : 'Preparando', i ? `${fmtTam(indo.bytes)} de ${fmtTam(i.size)}${v}` : '', indo.cancelando ? 'Parando' : 'Cancelar', '']
    $('#barra > i > i').style.transform = `scaleX(${i ? Math.min(1, indo.bytes / i.size) : 0})`
  } else if (n) t = [plural(n, 'escolhido', 'escolhidos'), fmtTam(soma([...fo.escolhidos])), 'Limpar', 'Baixar']
  else if (!fim) t = [plural(bons.length, 'take bom', 'takes bons'), fmtTam(soma(bons)), '', 'Baixar']
  else if (fim.failed) t = [fim.msg || 'Nem tudo veio', `${plural(fim.saved, 'salvo', 'salvos')}, ${plural(fim.failed, 'faltando', 'faltando')}`, 'Fechar', fim.faltam.length ? 'Repetir' : '']
  else t = [plural(fim.saved, 'arquivo salvo', 'arquivos salvos'), 'na galeria, pasta TWB', 'Fechar', 'Ver']
  $('#barra b').textContent = t[0]
  $('#barra span').textContent = t[1]
  $('#barra-nao').textContent = t[2]
  $('#barra-nao').hidden = !t[2]
  $('#barra-sim').textContent = t[3]
  $('#barra-sim').hidden = !t[3]
}

function escolhe(ids, sim) {
  fo.fim = null
  for (const id of ids) {
    if (sim) fo.escolhidos.add(id)
    else fo.escolhidos.delete(id)
    const c = fo.celulas.get(id)
    if (c) pintaMini(c)
  }
  pintaBarra()
}

function baixa(ids) {
  if (fo.indo || !ids.length) return
  escolhe([...fo.escolhidos], false)
  fo.fim = null
  fo.indo = { id: 0, index: 0, count: ids.length, bytes: 0, vel: 0, faltam: new Set(ids) }
  pintaFotos()
  Native.transfer(JSON.stringify(ids))
}

function abreVisor(i) {
  fo.aberto = i
  const im = $('#visor img')
  const url = miniatura(i)
  im.hidden = !url
  if (url) im.src = url
  const d = i.date
  $('#visor figure svg').style.display = i.kind === 'video' ? '' : 'none'
  $('#visor b').textContent = i.name
  $('#visor span').textContent = [fmtTam(i.size), fmtDia(d) + (d.length >= 13 ? `, ${d.slice(9, 11)}:${d.slice(11, 13)}` : ''), fiscal.notas.get(i.id)].filter(Boolean).join(' · ')
  pintaVisor()
  $('#visor').hidden = false
  if (i.kind === 'foto' && !fo.indo) Native.preview(i.id)
}
function pintaVisor() {
  if (!fo.aberto) return
  const tem = fo.baixados.has(chave(fo.aberto))
  $('#visor-baixar').textContent = tem ? 'Abrir no celular' : fo.indo ? 'Baixando' : 'Baixar para o celular'
  $('#visor-baixar').disabled = !tem && !!fo.indo
  $('#visor-bom').setAttribute('aria-pressed', fo.bons.has(fo.aberto.id))
  const l = luzDe(fo.aberto)
  $('#visor-luz').hidden = !l?.k
  if (l?.k) $('#visor-luz').textContent = `Repetir esta luz: ${l.certo ? '' : 'talvez '}${fmtK(l.k)} K${l.gm ? `, ${fmtGm(l.gm)}` : ''}`
  $('#visor-luz').disabled = !!fo.indo
}
function fechaVisor() {
  fo.aberto = null
  $('#visor').hidden = true
}
function abreNoCelular(id) {
  if (!Native.open(id)) $('#fotos-estado').textContent = 'nenhum app deste celular abre esse arquivo'
}

// ---- navegação ----
/** Desliza a pílula acesa até o item de número i. */
const pilula = (caixa, i) => $(caixa).style.setProperty('--i', i)
const calmo = matchMedia('(prefers-reduced-motion: reduce)')

/** A logo acompanha a rolagem da tela aberta. */
let quadro = 0
function rolou() {
  quadro ||= requestAnimationFrame(() => {
    quadro = 0
    $('#topo').style.setProperty('--rolagem', limita($(`main#${st.tab}`).scrollTop / 64, 0, 1))
  })
}

function vai(tab) {
  if (tab !== 'medir') fechaMapa()
  const mudou = st.tab !== tab
  st.tab = tab
  document.body.dataset.tab = tab
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.ir === tab) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  pilula('nav', ['medir', 'salvos', 'fotos', 'camera'].indexOf(tab))
  if (mudou) $('#topo').classList.add('trocando') // cada tela tem a sua rolagem: a logo vai até lá deslizando
  rolou()
  if (tab === 'salvos') pintaSalvos()
  if (tab === 'fotos') abreFotos()
  if (tab === 'camera') {
    pintaCorrecao()
    $('#registro').textContent = Native.log()
  }
  Native.meter(tab === 'medir')
}

const eventos = {
  insets({ top, bottom }) {
    document.documentElement.style.setProperty('--topo', `${top}px`)
    document.documentElement.style.setProperty('--base', `${bottom}px`)
    document.body.classList.toggle('teclado', bottom > 120)
    if (document.activeElement === $('#senha')) $('#senha').scrollIntoView({ block: 'center' })
  },
  live(e) {
    st.vivo = e
    olhaLuz(e)
    $('#aviso-medir').hidden = true
    if (st.res) return
    const v = corrige(e.k, e.gm)
    $('#vivo-k').textContent = fmtK(v.k)
    $('#vivo-gm').textContent = fmtGm(v.gm)
  },
  measured(e) {
    st.medindo = false
    if (e.error) return eventos.meterError({ msg: e.error })
    if (st.calibrando === 'mirar' && st.link === 'on') {
      st.calibrando = 'indo'
      st.folha = e
      pintaGuia()
      return Native.calibrate(arredK(e.k), arredGm(e.gm))
    }
    $('#disparo').removeAttribute('aria-busy')
    const v = corrige(e.k, e.gm)
    st.res = { ...v, brutoK: e.k, brutoGm: e.gm, estavel: e.settled, envio: 'fora' }
    enviarResultado()
  },
  calibrated(e) {
    const f = st.folha
    fimCal()
    if (e.error) return st.link === 'on' ? recado(e.error) : undefined
    st.correcao = { mired: 1e6 / e.k - 1e6 / f.k, gm: e.gm - f.gm }
    st.calibrado = true
    guardar('correcao', st.correcao)
    guardar('calibrado', true)
    st.clima = 'neutro' // a folha tem de sair branca
    guardar('clima', st.clima)
    st.res = { ...corrige(f.k, f.gm), brutoK: f.k, brutoGm: f.gm, estavel: true, folha: true, envio: 'fora' }
    enviarResultado()
  },
  meterError({ msg }) {
    st.medindo = false
    $('#disparo').removeAttribute('aria-busy')
    $('#aviso-medir').textContent = msg
    $('#aviso-medir').hidden = false
  },
  link({ state, msg, model }) {
    if (state === 'on' && st.link !== 'on') st.recem = true
    st.link = state
    if (model) st.modelo = model
    if (state !== 'on') {
      st.camera = null
      if (st.calibrando === 'mirar') fimCal()
      st.emUso = null
    }
    if (state === 'off') {
      if (painel.qual && painel.qual !== 'reels') fechaPainel()
      fo.estado = ''
      fo.itens.clear()
      fo.escolhidos.clear()
      if (fo.indo) eventos.transferEnd({ saved: 0, failed: fo.indo.faltam.size, msg: msg || 'A conexão com a câmera caiu.' })
      fechaVisor()
      if (st.tab === 'fotos') montaGaleria()
    } else if (st.tab === 'fotos') {
      if (state === 'on') Native.showCard(false)
      pintaFotos()
    }
    if (state !== 'off') st.dica = ''
    $('#cam-msg').textContent = msg || st.dica || ''
    if (msg && state === 'off' && st.tab !== 'camera') vai('camera') // o motivo e o que conferir estão lá
    pintaLink()
    if (st.tab === 'camera') $('#registro').textContent = Native.log()
    if (st.tab === 'salvos') pintaSalvos()
    if (!st.res) return
    // Quem conectou para ver as fotos não quer a câmera saindo do cartão para receber uma medição antiga.
    if (state === 'on' && st.res.envio === 'fora' && st.tab !== 'fotos') enviarResultado()
    else if (state === 'off') {
      if (st.res.envio !== 'erro') st.res.envio = 'fora'
      pintaResultado()
    }
  },
  camera(e) {
    st.camera = e
    registra(e)
    // mexeram no balanço pela própria câmera: o salvo deixou de estar em uso
    const s = st.emUso?.s === 'ok' && st.salvos.find((x) => x.id === st.emUso.id)
    if (s && (!e.kelvinMode || e.k !== s.k)) {
      st.emUso = null
      if (st.tab === 'salvos') pintaSalvos()
    }
    pintaCamera()
  },
  card({ state, msg, read, total }) {
    Object.assign(fo, { estado: state, msg, lidos: read, total })
    if (state === 'done') {
      // A miniatura de um vídeo pode estar num arquivo que só apareceu depois dele na lista.
      for (const i of fo.itens.values()) if (i.mini === 'nao' && i.kind === 'video') i.mini = ''
      pedeMinis()
    }
    if (st.tab === 'fotos') pintaFotos()
  },
  files({ items, first }) {
    if (first) {
      fiscal.dia = ''
      fiscal.faltam.clear()
      fiscal.notas.clear()
      fo.itens.clear()
      fo.escolhidos.clear()
      if (fo.onde === 'camera') montaGaleria()
    }
    for (const i of items) fo.itens.set(i.id, i)
    const mudou = contaBons()
    if (fo.onde !== 'camera' || st.tab !== 'fotos') return
    if (fo.tipo === 'bom') return mudou && montaGaleria() // um vídeo novo pode tomar a marca de outro
    for (const i of items) encaixa(i)
  },
  thumb({ id, ok }) {
    const i = fo.itens.get(id)
    if (!i) return
    i.mini = ok ? 'ok' : 'nao'
    if (fiscal.faltam.has(id)) leTom(id)
    const c = fo.celulas.get(id)
    if (c) pintaMini(c)
  },
  preview({ id, ok }) {
    if (!ok || fo.aberto?.id !== id) return
    $('#visor img').hidden = false
    $('#visor img').src = `previa/${id}?${Date.now()}`
  },
  transfer({ id, index, count, bytes }) {
    if (!fo.indo) return
    const agora = Date.now()
    if (fo.indo.id !== id || bytes < fo.indo.bytes) Object.assign(fo.indo, { id, desde: agora, base: bytes, vel: 0 })
    Object.assign(fo.indo, { index, count, bytes })
    if (agora - fo.indo.desde > 1500) fo.indo.vel = (bytes - fo.indo.base) / 1000 / (agora - fo.indo.desde)
    pintaBarra()
  },
  saved({ id, error }) {
    if (error) return
    fo.indo?.faltam.delete(id)
    if (fo.bons.has(id)) {
      bonsBaixados.add(chave(fo.itens.get(id)))
      guardar('bonsBaixados', [...bonsBaixados])
    }
    leCelular()
    const c = fo.celulas.get(id)
    if (c) pintaMini(c)
    pintaVisor()
    if (st.tab === 'fotos' && fo.onde === 'celular') montaGaleria()
  },
  transferEnd({ saved, failed, msg }) {
    if (!fo.indo) return
    const faltam = [...fo.indo.faltam]
    fo.indo = null
    fo.fim = { saved, failed, msg, faltam: st.link === 'on' ? faltam : [] }
    if (!failed) Native.tap(true)
    pintaVisor()
    pintaFotos()
  },
  applied(e) {
    const f = st.pedidos.get(e.id)
    st.pedidos.delete(e.id)
    if (!e.error) eventos.camera({ kelvinMode: true, k: e.k, gm: e.gm })
    f?.(e)
    if (st.tab === 'camera') $('#registro').textContent = Native.log()
  },
}

const img = new Image()
let desenhando = false
img.onload = () => {
  desenhando = false
  for (const c of document.querySelectorAll('.vidro > canvas')) {
    const r = c.parentElement.getBoundingClientRect()
    if (!r.width) continue
    const w = Math.ceil(r.width / 8)
    const h = Math.ceil(r.height / 8)
    if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h })
    c.getContext('2d').drawImage(img, -r.left / 8, -r.top / 8, innerWidth / 8, innerHeight / 8)
  }
}

window.TWB = {
  on: (e) => eventos[e.t]?.(e),
  glass(b64) {
    if (desenhando || st.tab !== 'medir') return
    desenhando = true
    img.src = 'data:image/jpeg;base64,' + b64
  },
  /** Botão Voltar do Android; devolve false quando não há o que fechar. */
  back() {
    if (!$('#folha').hidden) fechaFolha()
    else if (fechaFerramenta()) return true
    else if (!$('#visor').hidden) fechaVisor()
    else if (st.tab === 'fotos' && fo.escolhidos.size) escolhe([...fo.escolhidos], false)
    else if (st.tab !== 'medir') vai('medir')
    else if (st.calibrando === 'mirar') $('#guia button').click()
    else if (st.res) $('#de-novo').click()
    else return false
    return true
  },
}

// ---- toques ----
$('nav').onclick = (e) => {
  const b = e.target.closest('[data-ir]')
  if (!b) return
  if (!calmo.matches) b.firstElementChild.animate({ transform: ['scale(1)', 'scale(.92)', 'scale(1.08)', 'scale(1)'] }, { duration: 380, easing: 'ease-out' })
  vai(b.dataset.ir)
}
for (const m of document.querySelectorAll('.pagina')) {
  m.addEventListener(
    'scroll',
    () => {
      $('#topo').classList.remove('trocando')
      rolou()
    },
    { passive: true },
  )
}
$('#status').onclick = () => {
  const senha = ler('senha', '')
  if (st.link === 'off' && senha && st.tab !== 'camera') conecta(senha)
  else vai('camera')
}
$('#disparo').onclick = medir
$('#aviso-medir').onclick = () => {
  if (/permissão/.test($('#aviso-medir').textContent)) Native.openAppSettings()
  $('#aviso-medir').hidden = true
}
$('#resultado').onclick = (e) => {
  const b = e.target.closest('[data-k], [data-gm]')
  if (b) ajusta(+(b.dataset.k || 0), +(b.dataset.gm || 0))
}
$('#envio').onclick = () => {
  if (st.res.envio === 'fora' && st.link !== 'on') vai('camera')
  else if (st.res.envio === 'erro' || st.res.envio === 'fora') enviarResultado()
}
$('#de-novo').onclick = () => {
  clearTimeout(atraso)
  st.res = null
  pintaResultado()
}
$('#salvar').onclick = () => abreFolha(null)
$('#lembrar').onclick = () => {
  const r = st.res
  const c = climaAtual()
  st.correcao = { mired: 1e6 / r.k - c.mired - 1e6 / r.brutoK, gm: r.gm - c.gm - r.brutoGm }
  st.calibrado = false
  guardar('correcao', st.correcao)
  guardar('calibrado', false)
  r.lembrado = true
  pintaResultado()
  $('#res-nota').textContent = 'Correção guardada. Dá para zerar na aba Câmera.'
}
$('#folha form').onsubmit = (e) => {
  e.preventDefault()
  const nome = $('#nome').value.trim() || 'Sem nome'
  if (editando) editando.nome = nome
  else if (folha.tipo === 'clima') {
    const c = { id: Date.now(), nome, mired: folha.clima.mired, gm: folha.clima.gm }
    st.climas.push(c)
    if (painel.qual) {
      fechaPainel()
      escolheClima(c.id)
    } else guardar('clima', (st.clima = c.id)) // o resultado na tela já é ele
  } else st.salvos.unshift({ id: Date.now(), nome, k: st.res.k, gm: st.res.gm })
  guardar('salvos', st.salvos)
  guardar('climas', st.climas)
  pintaClimas()
  fechaFolha()
  if (editando) pintaSalvos()
  else vai('salvos')
}
$('#folha-nao').onclick = () => {
  if (editando) {
    st.salvos = st.salvos.filter((s) => s !== editando)
    st.climas = st.climas.filter((c) => c !== editando)
    guardar('salvos', st.salvos)
    guardar('climas', st.climas)
    if (climaAtual().id !== st.clima) guardar('clima', (st.clima = 'neutro'))
    pintaClimas()
    pintaSalvos()
  }
  fechaFolha()
}
$('#folha').onclick = (e) => {
  if (e.target.id === 'folha') fechaFolha()
}
$('#conectar').onclick = () => {
  if (st.link !== 'off') return Native.disconnect()
  const senha = $('#senha').value.trim()
  guardar('senha', senha)
  $('#senha').blur()
  conecta(senha)
}
$('#onde').onclick = (e) => {
  const b = e.target.closest('[data-onde]')
  if (!b) return
  fo.onde = b.dataset.onde
  if (fo.onde === 'celular') leCelular()
  montaGaleria()
}
$('#filtro').onclick = (e) => {
  const b = e.target.closest('[data-tipo]')
  if (!b) return
  fo.tipo = b.dataset.tipo
  guardar('tipo', fo.tipo)
  Native.want(queLer()) // esse tipo passa a ser lido primeiro
  montaGaleria()
}
$('#reler').onclick = () => Native.showCard(true)
$('#fotos-aviso button').onclick = () => {
  if (st.link === 'on' && fo.estado === 'error') return Native.showCard(true)
  const senha = ler('senha', '')
  if (st.link === 'off' && senha) return conecta(senha)
  if (st.link === 'on') Native.disconnect()
  vai('camera')
  $('#cam-msg').textContent = st.dica = 'Prepare a câmera como está logo abaixo, digite a senha e conecte.'
}
$('#galeria').onclick = (e) => {
  const cor = e.target.closest('[data-compara]')
  if (cor) return comparaCor(cor.closest('section').dataset.dia)
  const dia = e.target.closest('[data-escolhe-dia]')
  if (dia) {
    const ids = [...dia.closest('section').querySelectorAll('.mini')].map((c) => c.item.id)
    return escolhe(ids, !ids.every((id) => fo.escolhidos.has(id)))
  }
  const i = e.target.closest('.mini')?.item
  if (!i) return
  if (i.local) abreNoCelular(i.id)
  else if (e.target.closest('.marca') || fo.escolhidos.size) escolhe([i.id], !fo.escolhidos.has(i.id))
  else abreVisor(i)
}
$('#barra-nao').onclick = () => {
  if (fo.indo) {
    fo.indo.cancelando = true
    Native.cancelTransfer()
  } else if (fo.escolhidos.size) escolhe([...fo.escolhidos], false)
  fo.fim = null
  pintaBarra()
}
$('#barra-sim').onclick = () => {
  if (fo.escolhidos.size) return baixa([...fo.escolhidos])
  if (!fo.fim) return baixa(bonsParaBaixar())
  if (fo.fim.failed) return baixa(fo.fim.faltam)
  fo.fim = null
  $('[data-onde=celular]').click()
}
$('#visor-fechar').onclick = fechaVisor
$('#visor-baixar').onclick = () => {
  const i = fo.aberto
  const local = fo.baixados.get(chave(i))
  if (local) return abreNoCelular(local)
  fechaVisor()
  baixa([i.id])
}
$('#visor-bom').onclick = () => mudaEstrela(fo.aberto)
$('#visor-luz').onclick = () => repeteLuz(fo.aberto)
for (const b of document.querySelectorAll('.take')) b.onclick = () => marcaTake(b)
for (const d of document.querySelectorAll('.climas')) {
  d.onclick = (e) => {
    const b = e.target.closest('[data-clima]')
    if (b) escolheClima(todosClimas().find((c) => String(c.id) === b.dataset.clima).id)
  }
}
$('#folha-tipo').onclick = (e) => {
  const b = e.target.closest('[data-folha]')
  if (b) escolheFolha(b.dataset.folha)
}
$('#calibrar').onclick = () => {
  $('#cam-msg').textContent = ''
  st.res = null
  st.calibrando ||= 'mirar'
  vai('medir')
  pintaResultado()
}
$('#guia button').onclick = () => {
  fimCal()
  vai('camera')
}
$('#cor-zerar').onclick = () => {
  st.correcao = { mired: 0, gm: 0 }
  st.calibrado = false
  guardar('correcao', st.correcao)
  guardar('calibrado', false)
  pintaCorrecao()
}
$('#wifi').onclick = () => Native.openWifi()
$('#copiar').onclick = () => {
  Native.copyLog()
  $('#copiar').textContent = 'Copiado'
  setTimeout(() => ($('#copiar').textContent = 'Copiar'), 1500)
}

/** Chamada no fim do ferramentas.js, quando está tudo carregado. */
function comeca() {
  Native.ready()
  // Versões antigas guardavam a senha da Conexão com smartphone separada da do PC Remoto.
  if (ler('senhaFotos', '')) {
    guardar('senha', ler('senhaFotos', ''))
    guardar('senhaFotos', '')
  }
  $('#senha').value = ler('senha', '')
  Native.want(queLer())
  pintaClimas()
  pintaLink()
  vai('medir')
  Native.connectIfNear(false)
}
