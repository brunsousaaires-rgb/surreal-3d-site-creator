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
  proximoId: 1,
  pedidos: new Map(),
}

// ---- contas ----
const limita = (v, a, b) => Math.min(b, Math.max(a, v))
const arredK = (k) => limita(Math.round(k / 100) * 100, K_MIN, K_MAX)
const arredGm = (g) => limita(Math.round(g * 2) / 2, -GM_MAX, GM_MAX) || 0
const corrige = (k, gm) => ({ k: arredK(1e6 / (1e6 / k + st.correcao.mired)), gm: arredGm(gm + st.correcao.gm) })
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
  pintaGuia()
  if (!r) return
  $('#res-k').textContent = fmtK(r.k)
  $('#res-gm').textContent = fmtGm(r.gm)
  $('#bolinha').style.transform = `translateY(${(-r.gm / GM_MAX) * ($('.cores').clientHeight / 2)}px)`
  const nome = st.modelo || 'ZV-E10'
  const envio = {
    fora: ['fora', 'i-enviar', 'Conectar a câmera para enviar'],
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
  else if (r.folha) nota = 'Calibrado: a folha ficou neutra na imagem da câmera. Vale para as próximas medições.'
  else nota = 'Ficou diferente na câmera? Ajuste no − e no +.'
  $('#res-nota').textContent = nota
  const auto = corrige(r.brutoK, r.brutoGm)
  $('#lembrar').hidden = r.lembrado || (r.k === auto.k && r.gm === auto.gm)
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

// ---- salvos ----
function pintaSalvos() {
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
  $('#vazio').hidden = st.salvos.length > 0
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
function abreFolha(salvo) {
  editando = salvo
  const v = salvo || st.res
  $('#folha h2').textContent = salvo ? 'Editar balanço' : 'Salvar balanço'
  $('#folha p').textContent = `${fmtK(v.k)} K · G-M ${fmtGm(v.gm)}`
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
  $('#conectar').textContent = { off: 'Conectar', on: 'Desconectar' }[s] || 'Cancelar'
  $('#conectar').classList.toggle('cheio', s === 'off')
  pintaCamera()
  pintaCal()
}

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
}

function pintaCorrecao() {
  const { mired, gm } = st.correcao
  pintaCal()
  $('#cor').hidden = !mired && !gm
  const k = Math.round((1e6 / (1e6 / 5500 + mired) - 5500) / 10) * 10
  $('#cor-texto').textContent = `As medições saem com ${k < 0 ? '−' : '+'}${fmtK(Math.abs(k))} K (em 5.500 K) e G-M ${fmtGm(arredGm(gm))}, ${st.calibrado ? 'pela calibração' : 'como você ajustou'}.`
}

// ---- navegação ----
function vai(tab) {
  st.tab = tab
  document.body.dataset.tab = tab
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.ir === tab) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  if (tab === 'salvos') pintaSalvos()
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
    st.link = state
    if (model) st.modelo = model
    if (state !== 'on') {
      st.camera = null
      if (st.calibrando === 'mirar') fimCal()
      st.emUso = null
    }
    $('#cam-msg').textContent = msg || ''
    if (msg && state === 'off' && st.tab !== 'camera') vai('camera') // o motivo e o que conferir estão lá
    pintaLink()
    if (st.tab === 'camera') $('#registro').textContent = Native.log()
    if (st.tab === 'salvos') pintaSalvos()
    if (!st.res) return
    if (state === 'on' && st.res.envio === 'fora') enviarResultado()
    else if (state === 'off') {
      if (st.res.envio !== 'erro') st.res.envio = 'fora'
      pintaResultado()
    }
  },
  camera(e) {
    st.camera = e
    // mexeram no balanço pela própria câmera: o salvo deixou de estar em uso
    const s = st.emUso?.s === 'ok' && st.salvos.find((x) => x.id === st.emUso.id)
    if (s && (!e.kelvinMode || e.k !== s.k)) {
      st.emUso = null
      if (st.tab === 'salvos') pintaSalvos()
    }
    pintaCamera()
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
  if (b) vai(b.dataset.ir)
}
$('#status').onclick = () => {
  const senha = ler('senha', '')
  if (st.link === 'off' && senha && st.tab !== 'camera') Native.connect(senha)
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
  if (st.res.envio === 'fora') vai('camera')
  else if (st.res.envio === 'erro') enviarResultado()
}
$('#de-novo').onclick = () => {
  clearTimeout(atraso)
  st.res = null
  pintaResultado()
}
$('#salvar').onclick = () => abreFolha(null)
$('#lembrar').onclick = () => {
  const r = st.res
  st.correcao = { mired: 1e6 / r.k - 1e6 / r.brutoK, gm: r.gm - r.brutoGm }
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
  else st.salvos.unshift({ id: Date.now(), nome, k: st.res.k, gm: st.res.gm })
  guardar('salvos', st.salvos)
  fechaFolha()
  if (editando) pintaSalvos()
  else vai('salvos')
}
$('#folha-nao').onclick = () => {
  if (editando) {
    st.salvos = st.salvos.filter((s) => s !== editando)
    guardar('salvos', st.salvos)
    pintaSalvos()
  }
  fechaFolha()
}
$('#folha').onclick = (e) => {
  if (e.target.id === 'folha') fechaFolha()
}
$('#senha').value = ler('senha', '')
$('#conectar').onclick = () => {
  if (st.link !== 'off') return Native.disconnect()
  const senha = $('#senha').value.trim()
  guardar('senha', senha)
  $('#senha').blur()
  Native.connect(senha)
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

Native.ready()
pintaLink()
vai('medir')
Native.connectIfNear()
