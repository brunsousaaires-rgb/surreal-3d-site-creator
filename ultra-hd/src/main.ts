import './style.css'
import { DEFAULT_SETTINGS, type FromWorker, type Precision, type Settings, type ToWorker } from './protocol'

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

const K_SETTINGS = 'uhd-settings-v1'
const K_DONE = 'uhd-done-v1'
const K_PRECISION = 'uhd-precision-v1'

let settings: Settings = { ...DEFAULT_SETTINGS, ...store.get<Partial<Settings>>(K_SETTINGS, {}) }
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
let nextId = 1
const jobs = new Map<number, Job>()

function startWorker() {
  ready = false
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<FromWorker>) => onWorker(e.data)
  worker.onerror = () => setEngine('error', 'Erro ao iniciar a IA. Recarregue a página.')
  const hint = store.get<Precision | null>(K_PRECISION, null)
  send({ type: 'init', denoise: settings.denoise, precision: hint ?? undefined })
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
      store.set(K_PRECISION, m.backend === 'webgpu' ? m.precision : null)
      if (m.note) console.info('[ultra-hd]', m.backend, m.precision, m.note)
      if (m.backend === 'webgpu') setEngine('gpu', `IA pronta · GPU${m.precision === 'fp16' ? ' (modo rápido)' : ''}`)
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
  run.disabled = !ready || running || pending === 0
  run.textContent = pending ? `Processar ${plural(pending, 'foto', 'fotos')}` : n ? 'Nada para processar' : 'Processar fotos'
  $<HTMLButtonElement>('test').disabled = !ready || running || n === 0 || testing
  $<HTMLLabelElement>('pick-label').classList.toggle('primary', n === 0)
  $('clear').hidden = running

  for (const seg of document.querySelectorAll<HTMLElement>('.seg')) {
    const name = seg.dataset.name as 'outScale' | 'quality' | 'denoise'
    for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) {
      b.setAttribute('aria-pressed', String(String(settings[name]) === b.dataset.v))
    }
    seg.setAttribute('aria-disabled', String(running))
  }
  $<HTMLInputElement>('intensity').disabled = running
  $<HTMLInputElement>('intensity').value = String(Math.round(settings.intensity * 100))
  $('intensity-out').textContent = `${Math.round(settings.intensity * 100)}%`
  $('quality-hint').textContent =
    settings.quality === 'fast'
      ? 'A IA trabalha na metade da resolução: cerca de 4× mais rápida. Ótima para redes sociais, álbuns e telas.'
      : 'A IA trabalha na resolução total: detalhe máximo para impressão grande, mas cerca de 4× mais lenta.'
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
  setTimeout(() => URL.revokeObjectURL(url), 120_000)
}

// ---------- tela acesa durante o lote ----------

let wakeLock: WakeLockSentinel | null = null
async function keepAwake() {
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) ?? null
  } catch {
    /* sem suporte ou negado */
  }
}
document.addEventListener('visibilitychange', () => {
  if (running && document.visibilityState === 'visible') void keepAwake()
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
      (n > 1 ? `Estimativa para ${n} fotos parecidas: ~${fmtTime(r.ms * n)}.` : '')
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
  try {
    await wakeLock?.release()
  } catch {
    /* já liberado */
  }
  wakeLock = null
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
    if (!b || running) return
    const name = seg.dataset.name
    const v = b.dataset.v!
    if (name === 'outScale') settings.outScale = v === '2' ? 2 : 1
    if (name === 'quality') settings.quality = v === 'max' ? 'max' : 'fast'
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

window.addEventListener('beforeunload', (e) => {
  if (running) e.preventDefault()
})

$('build').textContent = ` · versão ${__APP_BUILD__}`
refresh()
startWorker()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
  })
}
