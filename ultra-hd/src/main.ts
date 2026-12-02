import './style.css'
import { DEFAULT_SETTINGS, type EngineHint, type FromWorker, type Quality, type Settings, type Stats, type ToWorker } from './protocol'
import { ponteInfo, ponteScan, ponteTcp } from './ponte'
import { FORMAT_JPEG, PtpError, PtpUsb, SONY, SonyTether, type CapturedPhoto, type PtpTransport } from './ptp'
import { newGuid, PtpIp } from './ptpip'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

// ---------- armazenamento local (tudo com try/catch: pode estar bloqueado) ----------

const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(key)
      return v ? (JSON.parse(v) as T) : fallback
    } catch {
      return fallback
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* sem espaço ou bloqueado: segue sem lembrar */
    }
  },
}

const K_SETTINGS = 'uhd-settings-v2'
const K_SETTINGS_OLD = 'uhd-settings-v1'
const K_DONE = 'uhd-done-v1'
const K_ENGINE = 'uhd-engine-v2'
const K_MODE = 'uhd-mode-v1'
const K_TETHER = 'uhd-tether-v1'
const K_LINK = 'uhd-link-v1'
const K_GUID = 'uhd-ptpip-guid-v1'
const K_CAMERA_IP = 'uhd-camera-ip-v1'

// v1 → v2: o padrão de velocidade virou Turbo; o resto dos ajustes antigos continua valendo.
const oldSettings = store.get<Partial<Settings>>(K_SETTINGS_OLD, {})
delete oldSettings.quality
let settings: Settings = { ...DEFAULT_SETTINGS, ...oldSettings, ...store.get<Partial<Settings>>(K_SETTINGS, {}) }
const doneKeys = new Set<string>(store.get<string[]>(K_DONE, []))
const saveDone = () => store.set(K_DONE, [...doneKeys].slice(-5000))

// ---------- worker ----------

interface Job {
  resolve: (r: Extract<FromWorker, { type: 'done' }>) => void
  reject: (e: Error & { cancelled?: boolean }) => void
  onProgress?: (done: number, total: number) => void
}

let worker: Worker
let ready = false
let engineLabel = ''
let nextId = 1
const jobs = new Map<number, Job>()

function startWorker() {
  ready = false
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<FromWorker>) => onWorker(e.data)
  worker.onerror = () => setEngine('error', 'Erro ao iniciar a IA. Recarregue a página.')
  const hint = store.get<EngineHint | null>(K_ENGINE, null)
  send({ type: 'init', denoise: settings.denoise, hint: hint ?? undefined })
}

function send(m: ToWorker) {
  worker.postMessage(m)
}

function onWorker(m: FromWorker) {
  switch (m.type) {
    case 'status':
      setEngine('loading', m.message)
      break
    case 'ready':
      ready = true
      store.set(K_ENGINE, m.hint ?? null)
      if (m.note) console.info('[ultra-hd]', m.engine, m.precision, m.note)
      engineLabel = `${m.engine === 'gpu' ? 'motor próprio' : m.engine === 'ort' ? 'motor ONNX' : 'processador'} ${m.precision}`
      if (m.engine !== 'wasm') setEngine('gpu', `IA pronta · GPU · ${engineLabel}`)
      else setEngine('cpu', 'Sem GPU no navegador: vai funcionar, mas muito devagar. Use o Chrome atualizado.')
      refresh()
      break
    case 'fatal':
      setEngine('error', `A IA não carregou: ${m.message}`)
      break
    case 'progress':
      jobs.get(m.id)?.onProgress?.(m.done, m.total)
      break
    case 'done': {
      const j = jobs.get(m.id)
      jobs.delete(m.id)
      j?.resolve(m)
      break
    }
    case 'error': {
      const j = jobs.get(m.id)
      jobs.delete(m.id)
      j?.reject(Object.assign(new Error(m.message), { cancelled: m.cancelled }))
      break
    }
  }
}

function enhance(file: File, onProgress?: Job['onProgress']) {
  const id = nextId++
  const promise = new Promise<Extract<FromWorker, { type: 'done' }>>((resolve, reject) => {
    jobs.set(id, { resolve, reject, onProgress })
  })
  send({ type: 'process', id, file, settings: { ...settings } })
  return { id, promise }
}

/** Se a GPU travar (acontece em celular quente), reinicia a IA e tenta de novo uma vez. */
async function enhanceWithRetry(file: File, onProgress: Job['onProgress'], onStart: (id: number) => void) {
  for (let attempt = 0; ; attempt++) {
    const job = enhance(file, onProgress)
    onStart(job.id)
    try {
      return await job.promise
    } catch (err) {
      const e = err as Error & { cancelled?: boolean }
      const fileProblem = /abrir|HEIC/i.test(e.message)
      if (e.cancelled || fileProblem || attempt >= 1) throw e
      worker.terminate()
      for (const [, j] of jobs) j.reject(new Error('reiniciada'))
      jobs.clear()
      startWorker()
    }
  }
}

// ---------- tela ----------

type Status = 'pending' | 'done' | 'error'
interface Item {
  file: File
  key: string
  status: Status
}
let items: Item[] = []
let running = false
let paused = false
let stopRequested = false
let currentJob = 0
let dirHandle: FileSystemDirectoryHandle | null = null

const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`
const outName = (name: string) => `${name.replace(/\.[^.]+$/, '')}_UltraHD.jpg`

function setEngine(state: 'loading' | 'gpu' | 'cpu' | 'error', text: string) {
  $('engine').dataset.state = state
  $('engine-text').textContent = text
}

function fmtTime(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return `${h} h ${String(m % 60).padStart(2, '0')} min`
}
const fmtMB = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function toDo(): Item[] {
  const skip = $<HTMLInputElement>('skip-done').checked
  return items.filter((i) => i.status === 'pending' && !(skip && doneKeys.has(i.key)))
}

function refresh() {
  const n = items.length
  $('summary').hidden = n === 0
  $('count').textContent = plural(n, 'foto', 'fotos')
  $('size').textContent = n ? `· ${fmtMB(items.reduce((a, i) => a + i.file.size, 0))}` : ''
  const already = items.filter((i) => doneKeys.has(i.key)).length
  $('skip-row').hidden = already === 0
  $('done-count').textContent = String(already)

  const pending = toDo().length
  const run = $<HTMLButtonElement>('run')
  run.disabled = !ready || running || pending === 0 || tetherOn()
  run.textContent = pending ? `Processar ${plural(pending, 'foto', 'fotos')}` : n ? 'Nada para processar' : 'Processar fotos'
  $<HTMLButtonElement>('test').disabled = !ready || running || n === 0 || testing
  $<HTMLLabelElement>('pick-label').classList.toggle('primary', n === 0)
  $('clear').hidden = running
  if (tetherOn() && pending) run.textContent = 'Desconecte a câmera para processar o lote'

  document.body.dataset.mode = mode
  for (const t of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
    t.setAttribute('aria-selected', String(t.dataset.tab === mode))
  }
  document.body.dataset.link = link
  const tc = $<HTMLButtonElement>('t-connect')
  tc.textContent = tetherLive ? 'Desconectar câmera' : tetherWanted ? 'Parar de tentar' : 'Conectar câmera'
  tc.classList.toggle('primary', !tetherWanted)
  tc.disabled = running || (link === 'usb' && !('usb' in navigator))
  $('t-dest').innerHTML = dirHandle
    ? `As fotos vão para a pasta <b>${dirHandle.name.replace(/[<&]/g, '')}</b>: a original com o nome da câmera e a melhorada com o final <b>_UltraHD</b>.`
    : 'As fotos vão para <b>Downloads</b>: a original com o nome da câmera e a melhorada com o final <b>_UltraHD</b>.'

  for (const seg of document.querySelectorAll<HTMLElement>('.seg')) {
    const name = seg.dataset.name
    const value = name === 'link' ? link : String(settings[name as 'outScale' | 'quality' | 'denoise'])
    for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) {
      b.setAttribute('aria-pressed', String(value === b.dataset.v))
    }
    seg.setAttribute('aria-disabled', String(name === 'link' ? tetherWanted : running))
  }
  $<HTMLInputElement>('intensity').disabled = running
  $<HTMLInputElement>('intensity').value = String(Math.round(settings.intensity * 100))
  $('intensity-out').textContent = `${Math.round(settings.intensity * 100)}%`
  $('quality-hint').textContent = QUALITY_HINT[settings.quality] + (settings.outScale === 2 && settings.quality === 'turbo' ? ' No 2× maior, Turbo e Rápida são iguais.' : '')
}

const QUALITY_HINT: Record<Quality, string> = {
  turbo: 'A IA trabalha com 1/4 da resolução e a foto volta no tamanho original: a mais rápida. Ótima para Instagram, sites e celular.',
  fast: 'A IA trabalha na metade da resolução: cerca de 4× mais lenta que a Turbo, com mais detalhe fino.',
  max: 'A IA trabalha na resolução total: detalhe máximo para impressão grande, mas cerca de 16× mais lenta que a Turbo.',
}

/** "IA: 6 pedaços em 3,1 s (1500×1000) · motor próprio fp16" */
function statsText(st: Stats) {
  const eng = st.engine === 'gpu' ? 'motor próprio' : st.engine === 'ort' ? 'motor ONNX' : 'processador'
  return `IA: ${plural(st.tiles, 'pedaço', 'pedaços')} em ${(st.aiMs / 1000).toFixed(1)} s (${st.aiW}×${st.aiH}) · ${eng} ${st.precision}`
}

function addFiles(list: FileList | null) {
  if (!list) return
  const have = new Set(items.map((i) => i.key))
  for (const file of list) {
    const key = fileKey(file)
    if (have.has(key)) continue
    have.add(key)
    items.push({ file, key, status: 'pending' })
  }
  refresh()
}

async function save(blob: Blob, name: string) {
  if (dirHandle) {
    const fh = await dirHandle.getFileHandle(name, { create: true })
    const w = await fh.createWritable()
    await w.write(blob)
    await w.close()
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ---------- tela acesa durante o lote ----------

let wakeLock: WakeLockSentinel | null = null
async function keepAwake() {
  if (wakeLock && !wakeLock.released) return
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) ?? null
  } catch {
    /* sem suporte ou negado */
  }
}
async function releaseAwake() {
  if (running || tetherOn()) return
  try {
    await wakeLock?.release()
  } catch {
    /* já liberado */
  }
  wakeLock = null
}
document.addEventListener('visibilitychange', () => {
  if ((running || tetherOn()) && document.visibilityState === 'visible') void keepAwake()
})

// ---------- teste em uma foto ----------

let testing = false
let testIndex = 0
let testResult: { blob: Blob; name: string } | null = null
let urls: string[] = []
let zoomed = false
let testMs = 0 // tempo da última foto de teste, para estimar o lote antes da 1ª ficar pronta

async function runTest(next: boolean) {
  if (!items.length || testing) return
  if (next) testIndex = (testIndex + 1) % items.length
  const item = items[Math.min(testIndex, items.length - 1)]
  testing = true
  refresh()
  const info = $('test-info')
  info.hidden = false
  info.textContent = `Processando ${item.file.name}…`
  try {
    const r = await enhanceWithRetry(
      item.file,
      (d, t) => (info.textContent = `Processando ${item.file.name}… ${Math.round((d / t) * 100)}%`),
      () => {},
    )
    for (const u of urls) URL.revokeObjectURL(u)
    urls = [URL.createObjectURL(item.file), URL.createObjectURL(r.blob)]
    $<HTMLImageElement>('before').src = urls[0]
    $<HTMLImageElement>('after').src = urls[1]
    const compare = $('compare')
    compare.style.aspectRatio = `${r.width} / ${r.height}`
    compare.dataset.w = String(r.width)
    setZoom(false)
    $('preview').hidden = false
    testResult = { blob: r.blob, name: outName(item.file.name) }
    testMs = r.ms
    const n = toDo().length || items.length
    info.textContent =
      `${(r.ms / 1000).toFixed(1)} s nesta foto (${r.width}×${r.height}${r.capped ? ', limitada pela memória' : ''}). ` +
      (n > 1 ? `Estimativa para ${n} fotos parecidas: ~${fmtTime(r.ms * n)}. ` : '') +
      statsText(r.stats)
  } catch (err) {
    info.textContent = `Não deu certo: ${(err as Error).message}`
  } finally {
    testing = false
    refresh()
  }
}

function setZoom(on: boolean) {
  zoomed = on
  const compare = $('compare')
  const w = Number(compare.dataset.w || 0)
  compare.style.width = on && w ? `${w / devicePixelRatio}px` : '100%'
  $('zoom').textContent = on ? 'Ver inteira' : 'Ver em 100%'
  const wrap = $('compare-wrap')
  if (on) {
    requestAnimationFrame(() => {
      wrap.scrollLeft = (wrap.scrollWidth - wrap.clientWidth) / 2
      wrap.scrollTop = (wrap.scrollHeight - wrap.clientHeight) / 2
    })
  }
}

// ---------- lote ----------

let resumeWaiter: (() => void) | null = null

async function runBatch() {
  const queue = toDo()
  if (!queue.length || running) return
  running = true
  paused = false
  stopRequested = false
  $('final').hidden = true
  $('errors').replaceChildren()
  $('p-last').textContent = ''
  $('progress').hidden = false
  $('pause').textContent = 'Pausar'
  refresh()
  await keepAwake()

  const started = performance.now()
  let ok = 0
  let failed = 0
  let workMs = 0
  const total = queue.length
  const barAll = $('bar-all')
  const barOne = $('bar-one')

  const showCounts = (current: number) => {
    $('p-count').textContent = `Foto ${Math.min(current, total)} de ${total}`
    barAll.style.width = `${((ok + failed) / total) * 100}%`
    const left = total - ok - failed
    const avg = ok ? workMs / ok : testMs
    $('p-eta').textContent = avg ? `faltam ~${fmtTime(avg * left)}` : 'calculando…'
  }

  for (let i = 0; i < queue.length; i++) {
    if (stopRequested) break
    if (paused) {
      $('p-current').textContent = 'Pausado. Toque em Continuar.'
      await new Promise<void>((r) => (resumeWaiter = r))
      if (stopRequested) break
    }
    const item = queue[i]
    showCounts(i + 1)
    barOne.style.width = '0'
    $('p-current').textContent = item.file.name
    try {
      const r = await enhanceWithRetry(
        item.file,
        (d, t) => (barOne.style.width = `${(d / t) * 100}%`),
        (id) => (currentJob = id),
      )
      await save(r.blob, outName(item.file.name))
      item.status = 'done'
      doneKeys.add(item.key)
      saveDone()
      ok++
      workMs += r.ms
      $('p-last').textContent = `Última: ${(r.ms / 1000).toFixed(1)} s no total · ${statsText(r.stats)}`
    } catch (err) {
      const e = err as Error & { cancelled?: boolean }
      if (e.cancelled) break
      item.status = 'error'
      failed++
      const li = document.createElement('li')
      li.textContent = `${item.file.name}: ${e.message}`
      $('errors').append(li)
    }
    showCounts(i + 2)
  }

  running = false
  currentJob = 0
  await releaseAwake()
  $('progress').hidden = true
  const final = $('final')
  final.hidden = false
  const where = dirHandle ? `na pasta ${dirHandle.name}` : 'em Downloads'
  const elapsed = fmtTime(performance.now() - started)
  final.textContent = stopRequested
    ? `Parado. ${plural(ok, 'foto salva', 'fotos salvas')} ${where}. Toque em Processar para continuar de onde parou.`
    : `Pronto! ${plural(ok, 'foto salva', 'fotos salvas')} ${where} em ${elapsed}.${failed ? ` ${failed} com erro (lista abaixo).` : ''}`
  navigator.vibrate?.([200, 100, 200])
  refresh()
}

// ---------- câmera (captura vinculada, pelo cabo ou pelo Wi-Fi) ----------

let mode: 'batch' | 'tether' = store.get<'batch' | 'tether'>(K_MODE, 'batch') === 'tether' ? 'tether' : 'batch'
let link: 'usb' | 'wifi' = store.get<string>(K_LINK, 'usb') === 'wifi' ? 'wifi' : 'usb'
let tether: SonyTether | null = null
let tetherWanted = false
let tetherConnecting = false
let tetherLive = false
let wifiTimer: ReturnType<typeof setTimeout> | null = null
const tetherPrefs = { auto: true, orig: true, ...store.get<{ auto?: boolean; orig?: boolean }>(K_TETHER, {}) }
const tlog: string[] = []
let tReceived = 0
let tDone = 0
let tFailed = 0
let tBusy = false
interface TJob {
  file: File
  fig: HTMLElement
}
const tQueue: TJob[] = []
const live: { before: string | null; after: string | null; name: string } = { before: null, after: null, name: '' }

function tetherOn() {
  return tetherWanted
}

function tLog(msg: string) {
  const line = `${new Date().toLocaleTimeString('pt-BR')} ${msg}`
  tlog.push(line)
  if (tlog.length > 500) tlog.splice(0, tlog.length - 500)
  $('t-log').textContent = tlog.join('\n')
}

function tStatus(state: 'off' | 'connecting' | 'on' | 'error', text: string) {
  $('t-status').dataset.state = state
  $('t-status-text').textContent = text
}

function tCounts() {
  $('t-received').textContent = plural(tReceived, 'recebida', 'recebidas')
  $('t-done').textContent = tetherPrefs.auto ? `${tDone} em Ultra HD` : ''
  const q = tQueue.length + (tBusy ? 1 : 0)
  $('t-queue').textContent = [q ? `${q} na fila` : '', tFailed ? `${tFailed} com erro` : ''].filter(Boolean).join(' · ')
}

function showLive(which: 'before' | 'after') {
  const url = which === 'after' && live.after ? live.after : live.before
  const img = $<HTMLImageElement>('t-img')
  if (url) img.src = url
  else img.removeAttribute('src')
  $('t-empty').hidden = !!url
  $('t-badge').hidden = !url
  $('t-badge').textContent = which === 'after' && live.after ? 'Ultra HD' : live.after ? 'Antes' : tetherPrefs.auto ? 'Original · melhorando…' : 'Original'
  $('t-hold').hidden = !live.after
}

function setLive(name: string, before: Blob) {
  if (live.before) URL.revokeObjectURL(live.before)
  if (live.after) URL.revokeObjectURL(live.after)
  live.name = name
  live.before = URL.createObjectURL(before)
  live.after = null
  showLive('before')
}

async function makeThumb(file: Blob): Promise<string> {
  try {
    const bmp = await createImageBitmap(file, { resizeWidth: 192, resizeQuality: 'medium', imageOrientation: 'from-image' })
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    c.getContext('2d')!.drawImage(bmp, 0, 0)
    bmp.close()
    return URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 }))
  } catch {
    return ''
  }
}

function addThumb(name: string, state: string): HTMLElement {
  const fig = document.createElement('figure')
  fig.dataset.state = state
  const img = document.createElement('img')
  img.alt = ''
  const cap = document.createElement('figcaption')
  cap.textContent = name
  fig.append(img, cap)
  const box = $('t-thumbs')
  box.prepend(fig)
  while (box.children.length > 30) {
    const old = box.lastElementChild as HTMLElement
    const src = old.querySelector('img')?.src
    if (src) URL.revokeObjectURL(src)
    old.remove()
  }
  return fig
}

function setThumb(fig: HTMLElement, state: string, caption?: string, url?: string) {
  fig.dataset.state = state
  if (caption) fig.querySelector('figcaption')!.textContent = caption
  if (url) {
    const img = fig.querySelector('img')!
    if (img.src) URL.revokeObjectURL(img.src)
    img.src = url
  }
}

async function onCaptured(p: CapturedPhoto) {
  tReceived++
  const isJpeg = p.format === FORMAT_JPEG || /\.jpe?g$/i.test(p.name)
  const file = new File([p.data as Uint8Array<ArrayBuffer>], p.name, { type: isJpeg ? 'image/jpeg' : 'application/octet-stream', lastModified: Date.now() })
  try {
    // RAW sempre é salvo (o Ultra HD não abre RAW); JPEG original conforme a opção.
    if (!isJpeg || tetherPrefs.orig || !tetherPrefs.auto) await save(file, p.name)
  } catch (err) {
    tLog(`Não consegui salvar ${p.name}: ${(err as Error).message}`)
  }
  if (!isJpeg) {
    tLog(`${p.name}: RAW salvo como veio (o Ultra HD usa o JPEG).`)
    tCounts()
    return
  }
  setLive(p.name, file)
  const fig = addThumb(p.name, tetherPrefs.auto ? 'queued' : 'done')
  void makeThumb(file).then((u) => u && setThumb(fig, fig.dataset.state ?? '', undefined, u))
  if (tetherPrefs.auto) {
    tQueue.push({ file, fig })
    void pumpTether()
  }
  tCounts()
}

async function pumpTether() {
  if (tBusy) return
  tBusy = true
  while (tQueue.length) {
    const job = tQueue.shift()!
    tCounts()
    setThumb(job.fig, 'working', `melhorando… ${job.file.name}`)
    const bar = $('t-bar')
    try {
      const r = await enhanceWithRetry(
        job.file,
        (d, t) => (bar.style.width = `${(d / t) * 100}%`),
        () => {},
      )
      await save(r.blob, outName(job.file.name))
      tDone++
      setThumb(job.fig, 'done', job.file.name, await makeThumb(r.blob))
      if (live.name === job.file.name) {
        live.after = URL.createObjectURL(r.blob)
        showLive('after')
      }
      tLog(`${job.file.name}: Ultra HD pronto em ${(r.ms / 1000).toFixed(1)} s (${statsText(r.stats)})`)
    } catch (err) {
      tFailed++
      setThumb(job.fig, 'error', `erro: ${job.file.name}`)
      tLog(`${job.file.name}: erro no Ultra HD — ${(err as Error).message}`)
    }
    bar.style.width = '0'
    tCounts()
  }
  tBusy = false
  tCounts()
}

function friendlyError(err: unknown, wifi: boolean): string {
  const e = err as Error
  if (e instanceof PtpError) return e.message
  if (wifi) return `A conexão Wi-Fi com a câmera caiu (${e?.message || e}).`
  const msg = `${e?.name ?? ''} ${e?.message ?? ''}`
  if (/claim/i.test(msg)) {
    return 'Outro app está usando a câmera. Feche o app que abriu ao conectar (galeria, câmera, arquivos), tire e ponha o cabo de novo.'
  }
  if (/access denied|SecurityError/i.test(msg)) return 'O Android não liberou o acesso à câmera. Tente conectar de novo e toque em Permitir.'
  return `A conexão com a câmera caiu (${e?.message || e}).`
}

// ---------- Wi-Fi: app Ponte ----------

/** Identidade fixa deste celular para a câmera (assim o pareamento vale para sempre). */
function cameraGuid(): Uint8Array {
  let h = store.get<string>(K_GUID, '')
  if (!/^[0-9a-f]{32}$/.test(h)) {
    h = [...newGuid()].map((b) => b.toString(16).padStart(2, '0')).join('')
    store.set(K_GUID, h)
  }
  return Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)))
}

const apkUrl = new URL(`${import.meta.env.BASE_URL}ponte/ultrahd-ponte.apk`, location.origin).href
$<HTMLAnchorElement>('ponte-open').href =
  `intent://start#Intent;scheme=ultrahd-ponte;package=io.github.ultrahd.ponte;S.browser_fallback_url=${encodeURIComponent(apkUrl)};end`

let checkingPonte = false
async function checkPonte() {
  if (link !== 'wifi' || mode !== 'tether' || checkingPonte) return
  checkingPonte = true
  const info = await ponteInfo()
  checkingPonte = false
  const box = $('ponte')
  if (info) {
    const nets = (info.networks ?? []).filter((n) => !n.address.startsWith('127.'))
    box.dataset.state = 'ok'
    $('ponte-text').textContent =
      `Ponte ligada (versão ${info.versionName})` +
      (nets.length ? ` · celular na rede ${nets.map((n) => n.address).join(', ')}` : ' · o celular não está em nenhum Wi-Fi')
  } else {
    box.dataset.state = 'missing'
    $('ponte-text').innerHTML =
      'A <b>Ponte</b> não está ligada. Se já instalou, toque em <b>Abrir a Ponte</b>; se ainda não, baixe e instale (só uma vez). ' +
      'Se o Chrome perguntar sobre acessar outros apps ou aparelhos, toque em <b>Permitir</b>.'
  }
}

async function wifiTransport(): Promise<PtpTransport> {
  tStatus('connecting', 'Procurando a Ponte…')
  if (!(await ponteInfo())) {
    void checkPonte()
    throw new PtpError('A Ponte não está ligada neste celular. Toque em Abrir a Ponte (ou instale) e o app tenta de novo sozinho.')
  }
  void checkPonte()
  tStatus('connecting', 'Procurando a câmera no Wi-Fi…')
  const manual = $<HTMLInputElement>('t-ip').value.trim()
  const hosts = await ponteScan([manual, store.get<string>(K_CAMERA_IP, ''), '192.168.122.1'])
  if (!hosts.length) {
    throw new PtpError(
      'Não achei a câmera no Wi-Fi. Confira se o celular está conectado na rede da câmera (DIRECT-…) e se o PC Remoto está ligado no modo Wi-Fi.',
    )
  }
  const host = hosts[0]
  store.set(K_CAMERA_IP, host)
  tLog(`Câmera no Wi-Fi em ${host}`)
  tStatus('connecting', `Conectando à câmera (${host})…`)
  return new PtpIp(() => ponteTcp(host), { guid: cameraGuid(), name: 'Ultra HD' }, tLog)
}

function scheduleWifiRetry(attempt: number) {
  if (wifiTimer) clearTimeout(wifiTimer)
  wifiTimer = setTimeout(
    () => {
      wifiTimer = null
      if (tetherWanted && !tether && !tetherConnecting && link === 'wifi') void tetherConnect(undefined, attempt + 1)
    },
    Math.min(3000 + attempt * 1500, 10000),
  )
}

// ---------- conectar / desconectar ----------

async function tetherConnect(device?: USBDevice, attempt = 0) {
  if (tetherConnecting || tether) return
  const wifi = link === 'wifi'
  if (!wifi && !('usb' in navigator)) return
  const auto = !!device || attempt > 0
  tetherConnecting = true
  if (!wifi && !device) {
    try {
      device = await navigator.usb.requestDevice({ filters: [{ classCode: 6 }, { vendorId: SONY.vendorId }] })
    } catch {
      tetherConnecting = false
      return // fechou a lista sem escolher
    }
  }
  tetherWanted = true
  refresh()
  tStatus('connecting', wifi ? 'Conectando pelo Wi-Fi…' : 'Conectando à câmera…')
  let t: SonyTether | null = null
  let failed = false
  try {
    const transport = wifi ? await wifiTransport() : new PtpUsb(device!, tLog)
    if (!tetherWanted) return // desistiu enquanto procurava
    t = new SonyTether(transport)
    tether = t
    const info = await t.connect()
    tetherConnecting = false
    tetherLive = true
    refresh()
    tStatus('on', `${info.model} conectada${wifi ? ' pelo Wi-Fi' : ''} · tire fotos na câmera`)
    $('t-live').hidden = false
    ;($(wifi ? 'howto-wifi' : 'howto') as HTMLDetailsElement).open = false
    $('t-status').scrollIntoView({ block: 'start', behavior: 'smooth' })
    showLive(live.after ? 'after' : 'before')
    tCounts()
    await keepAwake()
    await t.watch(onCaptured, (got, total) => {
      if (!tBusy) $('t-bar').style.width = `${(got / total) * 100}%`
    })
  } catch (err) {
    // Se a conexão já tinha sido fechada por nós (cabo saiu, Desconectar), não é erro.
    if (!t || !t.ptp.closed) {
      failed = true
      tLog(`Erro: ${(err as Error)?.name ?? ''} ${(err as Error)?.message ?? err}`)
      if (tetherWanted) tStatus('error', friendlyError(err, wifi) + (wifi ? ' Tentando de novo…' : ''))
      if (tetherWanted && wifi) {
        scheduleWifiRetry(attempt) // no Wi-Fi não há aviso de "câmera voltou": tenta de tempos em tempos
      } else if (tetherWanted && !(err instanceof PtpError) && attempt < 2) {
        // Erro de protocolo (modo errado, câmera não Sony) não adianta repetir; erro de USB às vezes sim.
        const d = device
        setTimeout(() => tetherWanted && void tetherConnect(d, attempt + 1), 3000)
      } else if (!auto) {
        tetherWanted = false // primeira conexão falhou: volta o botão para "Conectar"
      }
    }
  } finally {
    tetherConnecting = false
    tetherLive = false
    if (t && tether === t) tether = null
    await t?.stop().catch(() => {})
    if (!tetherWanted && !failed) tStatus('off', 'Câmera desconectada')
    else if (tetherWanted && !failed) {
      if (wifi) {
        tStatus('error', 'A câmera saiu do Wi-Fi. Tentando reconectar…')
        scheduleWifiRetry(0)
      } else tStatus('error', 'A câmera saiu. Ligue o cabo de novo: o app reconecta sozinho.')
    }
    await releaseAwake()
    refresh()
  }
}

async function tetherDisconnect() {
  tetherWanted = false
  tetherLive = false
  if (wifiTimer) clearTimeout(wifiTimer)
  wifiTimer = null
  const t = tether
  tether = null
  await t?.stop()
  tStatus('off', 'Câmera desconectada')
  await releaseAwake()
  refresh()
}

// ---------- eventos ----------

$<HTMLInputElement>('pick').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement
  addFiles(input.files)
  input.value = ''
})
$('clear').addEventListener('click', () => {
  if (running) return
  items = []
  testIndex = 0
  refresh()
})
$('skip-done').addEventListener('change', refresh)

for (const seg of document.querySelectorAll<HTMLElement>('.seg')) {
  seg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    const name = seg.dataset.name
    const v = b.dataset.v!
    if (name === 'link') {
      if (tetherWanted) return // troca só com a câmera desconectada
      link = v === 'wifi' ? 'wifi' : 'usb'
      store.set(K_LINK, link)
      refresh()
      void checkPonte()
      return
    }
    if (running) return
    if (name === 'outScale') settings.outScale = v === '2' ? 2 : 1
    if (name === 'quality') settings.quality = v === 'max' || v === 'fast' ? v : 'turbo'
    if (name === 'denoise') settings.denoise = Number(v)
    store.set(K_SETTINGS, settings)
    refresh()
  })
}
$<HTMLInputElement>('intensity').addEventListener('input', (e) => {
  settings.intensity = Number((e.target as HTMLInputElement).value) / 100
  store.set(K_SETTINGS, settings)
  $('intensity-out').textContent = `${Math.round(settings.intensity * 100)}%`
})

$('test').addEventListener('click', () => void runTest(false))
$('test-next').addEventListener('click', () => void runTest(true))
$('save-test').addEventListener('click', () => {
  if (testResult) void save(testResult.blob, testResult.name)
})
$('zoom').addEventListener('click', () => setZoom(!zoomed))
$<HTMLInputElement>('split').addEventListener('input', (e) => {
  $('compare').style.setProperty('--split', `${(e.target as HTMLInputElement).value}%`)
})

$('run').addEventListener('click', () => void runBatch())
$('pause').addEventListener('click', () => {
  paused = !paused
  $('pause').textContent = paused ? 'Continuar' : 'Pausar'
  if (paused) $('p-current').textContent = 'Vai pausar depois desta foto…'
  if (!paused && resumeWaiter) {
    resumeWaiter()
    resumeWaiter = null
  }
})
$('stop').addEventListener('click', () => {
  stopRequested = true
  if (currentJob) send({ type: 'cancel', id: currentJob })
  if (resumeWaiter) {
    resumeWaiter()
    resumeWaiter = null
  }
})

if ('showDirectoryPicker' in window) {
  $('dest-row').hidden = false
  $('dest-hint').textContent = 'Escolha uma pasta para salvar as fotos prontas (com o final _UltraHD), ou deixe em Downloads.'
  $('pick-dir').addEventListener('click', async () => {
    try {
      dirHandle = await (window as unknown as { showDirectoryPicker: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({
        mode: 'readwrite',
        id: 'ultra-hd-out',
        startIn: 'pictures',
      })
      $('dir-name').textContent = `Salvando em: ${dirHandle.name}`
    } catch {
      /* cancelou */
    }
  })
}

for (const t of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
  t.addEventListener('click', () => {
    mode = t.dataset.tab === 'tether' ? 'tether' : 'batch'
    store.set(K_MODE, mode)
    refresh()
    void checkPonte()
  })
}
$<HTMLInputElement>('t-auto').checked = tetherPrefs.auto
$<HTMLInputElement>('t-orig').checked = tetherPrefs.orig
for (const id of ['t-auto', 't-orig'] as const) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked
    if (id === 't-auto') tetherPrefs.auto = on
    else tetherPrefs.orig = on
    store.set(K_TETHER, tetherPrefs)
    tCounts()
  })
}
$('t-connect').addEventListener('click', () => void (tetherWanted ? tetherDisconnect() : tetherConnect()))
const hold = $('t-hold')
hold.addEventListener('pointerdown', () => showLive('before'))
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) hold.addEventListener(ev, () => showLive('after'))
hold.addEventListener('contextmenu', (e) => e.preventDefault())
$('t-copy').addEventListener('click', async () => {
  const text = [`Ultra HD ${__APP_BUILD__}`, navigator.userAgent, ...tlog].join('\n')
  try {
    await navigator.clipboard.writeText(text)
    $('t-copy').textContent = 'Copiado!'
  } catch {
    const r = document.createRange()
    r.selectNodeContents($('t-log'))
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(r)
  }
})
if ('usb' in navigator) {
  navigator.usb.addEventListener('connect', (e) => {
    if (link === 'usb' && tetherWanted && !tether) {
      tLog('Câmera ligada de novo, reconectando…')
      setTimeout(() => void tetherConnect(e.device), 1500)
    }
  })
  navigator.usb.addEventListener('disconnect', (e) => {
    if (tether && tether.ptp instanceof PtpUsb && e.device === tether.ptp.device) {
      tLog('Cabo desconectado ou câmera desligada.')
      void tether.stop()
    }
  })
} else {
  $('usb-missing').hidden = false
}
$('howto').toggleAttribute('open', !store.get<boolean>('uhd-howto-seen', false))
$('howto').addEventListener('toggle', () => store.set('uhd-howto-seen', true))
$('howto-wifi').toggleAttribute('open', !store.get<boolean>('uhd-howto-wifi-seen', false))
$('howto-wifi').addEventListener('toggle', () => store.set('uhd-howto-wifi-seen', true))
$<HTMLInputElement>('t-ip').value = store.get<string>('uhd-camera-ip-manual-v1', '')
$('t-ip').addEventListener('change', (e) => store.set('uhd-camera-ip-manual-v1', (e.target as HTMLInputElement).value.trim()))
// Voltando da Ponte (ou de outro app), confere de novo; e de tempos em tempos enquanto ela não aparece.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void checkPonte()
})
setInterval(() => {
  if (document.visibilityState === 'visible' && !tetherWanted && $('ponte').dataset.state !== 'ok') void checkPonte()
}, 5000)

window.addEventListener('beforeunload', (e) => {
  if (running || tetherOn()) e.preventDefault()
})

$('build').textContent = ` · versão ${__APP_BUILD__}`
refresh()
startWorker()
void checkPonte()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
  })
}
