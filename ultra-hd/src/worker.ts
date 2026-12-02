/// <reference lib="webworker" />
// Todo o processamento roda aqui, fora da tela, para a interface não travar.
// A IA roda na GPU do aparelho (WebGPU); nenhuma foto sai do celular.
//
// Dois motores fazem a mesma conta: o próprio (gpu-engine.ts) e o onnxruntime. Na primeira vez
// os dois são medidos neste aparelho e fica o mais rápido (com o resultado conferido contra a
// referência em fp32). A escolha volta para a tela, que devolve no próximo início.

import * as ort from 'onnxruntime-web/webgpu'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { copyExif } from './exif'
import { candidateShapes, GpuEngine, parseShape, shapeKey, type Shape, type TileJob } from './gpu-engine'
import { toHalfArray } from './half'
import { poolFactor, type Engine, type EngineHint, type FromWorker, type Precision, type Settings, type Stats, type ToWorker } from './protocol'

declare const self: DedicatedWorkerGlobalScope

/** onnxruntime: pedaço fixo (na resolução de entrada da IA). */
const TILE = 320
/** Margem extra em volta de cada pedaço, descartada depois, para não aparecer emenda. */
const PAD = 16
const IN = TILE + PAD * 2
/** Motor próprio: pedaços maiores (menos margem desperdiçada) e cortados no tamanho exato na borda. */
const GPU_TILE_F16 = 512
const GPU_TILE_F32 = 384
/** Limite da foto final para não estourar a memória do celular. */
const MAX_OUT_PIXELS = 64e6
const MAX_OUT_EDGE = 16384
/** Mudou o motor ou a medição → a dica guardada na tela deixa de valer. */
const HINT_VERSION = 2

const MODEL_DIR = `${import.meta.env.BASE_URL}model/`

ort.env.wasm.wasmPaths = { wasm: wasmUrl }
// GitHub Pages não manda os cabeçalhos de isolamento; sem eles não há threads no WASM.
ort.env.wasm.numThreads = 1
ort.env.logLevel = 'error'

let engine: Engine = 'wasm'
let precision: Precision = 'fp32'
let ortEp: 'webgpu' | 'wasm' = 'wasm'
let adapter: GPUAdapter | null = null
let gpu: GpuEngine | null = null
let weightsStrong: Float32Array | null = null
let weightsSoft: Float32Array | null = null
function dropGpu() {
  gpu?.destroy()
  gpu = null
}
let mixed: { denoise: number; f32: Float32Array; f16: Uint16Array | null } | null = null
const sessions = new Map<string, Promise<ort.InferenceSession>>()
const cancelled = new Set<number>()
const graphs = new Map<string, Promise<Uint8Array>>()

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer)
const status = (message: string) => post({ type: 'status', message })

async function fetchBytes(name: string): Promise<Uint8Array> {
  const res = await fetch(MODEL_DIR + name)
  if (!res.ok) throw new Error(`Não foi possível baixar ${name} (${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}

function graph(name: string): Promise<Uint8Array> {
  let g = graphs.get(name)
  if (!g) {
    g = fetchBytes(name)
    graphs.set(name, g)
    g.catch(() => graphs.delete(name))
  }
  return g
}

/** Mistura os dois conjuntos de pesos (como o "denoise strength" do Real-ESRGAN). */
function mixWeights(denoise: number) {
  if (mixed && mixed.denoise === denoise) return mixed
  const a = Math.min(1, Math.max(0, denoise))
  const s = weightsStrong!
  const w = weightsSoft!
  const out = new Float32Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = a * s[i] + (1 - a) * w[i]
  mixed = { denoise, f32: out, f16: null }
  gpu?.setWeights(out)
  return mixed
}

async function releaseSessions() {
  const all = [...sessions.values()]
  sessions.clear()
  for (const s of all) {
    try {
      await (await s).release()
    } catch {
      /* já liberada */
    }
  }
}

function session(k: 1 | 2 | 4, p: Precision): Promise<ort.InferenceSession> {
  const key = `${k}-${p}`
  let s = sessions.get(key)
  if (!s) {
    const m = mixed!
    if (p === 'fp16') m.f16 ??= toHalfArray(m.f32)
    const data = p === 'fp16' ? new Uint8Array(m.f16!.buffer) : new Uint8Array(m.f32.buffer)
    s = (async () => {
      const g = await graph(`ultrahd-k${k}${p === 'fp16' ? '-f16' : ''}.onnx`)
      return ort.InferenceSession.create(g, {
        executionProviders: [ortEp],
        externalData: [{ path: 'weights.bin', data }],
        freeDimensionOverrides: { h: IN, w: IN },
        graphOptimizationLevel: 'all',
      })
    })()
    sessions.set(key, s)
    s.catch(() => sessions.delete(key))
  }
  return s
}

// ---------------------------------------------------------------- medição no aparelho

/** Pedaço de teste com textura, bordas e gradiente: RGBA e a mesma coisa em float (NCHW). */
function testImage(n: number) {
  const px = new Uint8ClampedArray(n * n * 4)
  const f = new Float32Array(3 * n * n)
  let seed = 12345
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      const base = ((x >> 5) + (y >> 5)) % 2 ? 0.75 : 0.25
      for (let c = 0; c < 3; c++) {
        const v = Math.min(1, Math.max(0, base * 0.6 + (x / n) * 0.3 + (rnd() - 0.5) * 0.15 + c * 0.03))
        px[i * 4 + c] = Math.round(v * 255)
        f[c * n * n + i] = px[i * 4 + c] / 255
      }
      px[i * 4 + 3] = 255
    }
  return { n, px, f }
}
type TestImage = ReturnType<typeof testImage>

async function runOnce(s: ort.InferenceSession, input: Float32Array): Promise<{ out: Float32Array; ms: number }> {
  const t = performance.now()
  const r = await s.run({ input: new ort.Tensor('float32', input, [1, 3, IN, IN]) })
  const out = (r.output.data as Float32Array).slice()
  r.output.dispose()
  return { out, ms: performance.now() - t }
}

function maxDiff(a: Float32Array, b: Float32Array) {
  let m = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i])
    if (!(d <= m)) m = Number.isNaN(d) ? Infinity : d
  }
  return m
}

/** RGBA (n×n) contra referência float NCHW. */
function rgbaDiff(rgba: Uint8ClampedArray, ref: Float32Array, n: number) {
  let m = 0
  const plane = n * n
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(rgba[i * 4 + c] / 255 - ref[c * plane + i])
      if (!(d <= m)) m = Number.isNaN(d) ? Infinity : d
    }
  return m
}

const fullJob = (t: TestImage): TileJob => ({ px: t.px, rw: t.n, rh: t.n, ox: 0, oy: 0, w: t.n, h: t.n, cx: 0, cy: 0, cw: t.n, ch: t.n, k: 4 })

async function timed<T>(f: () => Promise<T>): Promise<{ r: T; ms: number }> {
  const t = performance.now()
  const r = await f()
  return { r, ms: performance.now() - t }
}

/** onnxruntime: tempo por pedaço em fp32 e fp16 (se bater com fp32). Devolve também a saída fp32. */
async function measureOrt(f16: boolean, t: TestImage) {
  const s32 = await session(4, 'fp32')
  await runOnce(s32, t.f)
  const a = await runOnce(s32, t.f)
  let best: { p: Precision; ms: number } = { p: 'fp32', ms: a.ms }
  let note = `onnx fp32 ${a.ms.toFixed(0)} ms`
  if (f16) {
    try {
      const s16 = await session(4, 'fp16')
      await runOnce(s16, t.f)
      const b = await runOnce(s16, t.f)
      const d = maxDiff(a.out, b.out)
      note += `, onnx fp16 ${b.ms.toFixed(0)} ms (dif ${d.toFixed(4)})`
      if (d < 0.03 && b.ms < a.ms) best = { p: 'fp16', ms: b.ms }
    } catch {
      note += ', onnx fp16 indisponível'
    }
  }
  await releaseSessions()
  return { ...best, ref: a.out, note }
}

/** Referência fp32 com o próprio motor (só se o onnxruntime não funcionou). */
async function ownReference(t: TestImage): Promise<Float32Array> {
  const e = await GpuEngine.create(adapter!, { f16: false, maxCore: t.n, pad: 0 })
  try {
    e.setWeights(mixed!.f32)
    await e.setShape(candidateShapes(false)[0])
    const rgba = await e.run(fullJob(t))
    const plane = t.n * t.n
    const f = new Float32Array(3 * plane)
    for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) f[c * plane + i] = rgba[i * 4 + c] / 255
    return f
  } finally {
    e.destroy()
  }
}

/** Motor próprio: escolhe o formato mais rápido e confere a precisão. */
async function measureGpu(f16: boolean, t: TestImage, ref: Float32Array | null) {
  const eng = await GpuEngine.create(adapter!, { f16, maxCore: f16 ? GPU_TILE_F16 : GPU_TILE_F32, pad: PAD })
  try {
    eng.setWeights(mixed!.f32)
    const s = 256
    const small: TileJob = { ...fullJob(t), w: s, h: s, cx: PAD, cy: PAD, cw: s - 2 * PAD, ch: s - 2 * PAD }
    let best: { shape: Shape; ms: number } | null = null
    const tried: string[] = []
    for (const shape of candidateShapes(f16)) {
      try {
        await eng.setShape(shape)
        const warm = await timed(() => eng.run(small))
        if (best && warm.ms > best.ms * 3) {
          tried.push(`${shapeKey(shape)} lento`)
          continue
        }
        const { ms } = await timed(() => eng.run(small))
        tried.push(`${shapeKey(shape)} ${ms.toFixed(0)}`)
        if (!best || ms < best.ms) best = { shape, ms }
      } catch (err) {
        tried.push(`${shapeKey(shape)} erro (${(err as Error).message.slice(0, 60)})`)
        if (eng.lost) throw new Error(`a GPU parou: ${eng.lost}`)
      }
    }
    if (!best) throw new Error(`nenhum formato funcionou: ${tried.join('; ')}`)
    const reference = ref ?? (await ownReference(t))
    const tries: Shape[] = [best.shape]
    if (f16) tries.push({ ...best.shape, acc: 'f32' })
    for (const shape of tries) {
      await eng.setShape(shape)
      await eng.run(fullJob(t))
      const { r, ms } = await timed(() => eng.run(fullJob(t)))
      const d = rgbaDiff(r, reference, t.n)
      tried.push(`${shapeKey(shape)} ${t.n}px ${ms.toFixed(0)} ms dif ${d.toFixed(4)}`)
      if (d < 0.03) return { eng, ms, note: `próprio ${f16 ? 'fp16' : 'fp32'}: ${tried.join(', ')}` }
    }
    throw new Error(`resultado diferente da referência: ${tried.join(', ')}`)
  } catch (err) {
    eng.destroy()
    throw err
  }
}

function readyHint(): EngineHint | undefined {
  if (engine === 'wasm') return undefined
  return { v: HINT_VERSION, engine, precision, shape: gpu?.shape ? shapeKey(gpu.shape) : undefined, ua: navigator.userAgent }
}

/** Usa o que já foi medido neste aparelho, sem medir de novo. */
async function fromHint(hint: EngineHint, f16: boolean): Promise<boolean> {
  if (hint.v !== HINT_VERSION || hint.ua !== navigator.userAgent) return false
  if (hint.precision === 'fp16' && !f16) return false
  if (hint.engine === 'gpu') {
    const shape = hint.shape ? parseShape(hint.shape) : null
    // fp32 só existe com acumulação f32; fp16 pode acumular em f16 ou f32.
    if (!shape || (hint.precision === 'fp32' && shape.acc !== 'f32')) return false
    const e = await GpuEngine.create(adapter!, { f16: hint.precision === 'fp16', maxCore: hint.precision === 'fp16' ? GPU_TILE_F16 : GPU_TILE_F32, pad: PAD })
    try {
      e.setWeights(mixed!.f32)
      await e.setShape(shape)
    } catch (err) {
      e.destroy()
      throw err
    }
    gpu = e
    engine = 'gpu'
  } else {
    engine = 'ort'
    await session(1, hint.precision)
  }
  precision = hint.precision
  return true
}

async function init(denoise: number, hint?: EngineHint) {
  status('Verificando a GPU…')
  dropGpu()
  adapter = null
  try {
    adapter = (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })) ?? null
  } catch {
    /* sem WebGPU */
  }
  const f16 = !!adapter?.features.has('shader-f16')
  ortEp = adapter ? 'webgpu' : 'wasm'
  if (adapter) ort.env.webgpu.powerPreference = 'high-performance'

  if (!weightsStrong || !weightsSoft) {
    status('Baixando a IA (≈10 MB, só na primeira vez)…')
    const [s, w] = await Promise.all([fetchBytes('weights-strong.bin'), fetchBytes('weights-soft.bin')])
    weightsStrong = new Float32Array(s.buffer, s.byteOffset, s.byteLength / 4)
    weightsSoft = new Float32Array(w.buffer, w.byteOffset, w.byteLength / 4)
  }
  await releaseSessions()
  mixed = null
  mixWeights(denoise)

  if (!adapter) {
    engine = 'wasm'
    precision = 'fp32'
    await session(1, 'fp32')
    post({ type: 'ready', engine, precision })
    return
  }

  status('Preparando a IA na GPU…')
  if (hint) {
    try {
      if (await fromHint(hint, f16)) {
        post({ type: 'ready', engine, precision, hint: readyHint() })
        return
      }
    } catch {
      dropGpu()
      await releaseSessions()
    }
  }

  status('Medindo a velocidade da GPU deste celular (só na primeira vez, até 1 min)…')
  const t = testImage(IN)
  const notes: string[] = []
  let ortRes: Awaited<ReturnType<typeof measureOrt>> | null = null
  try {
    ortRes = await measureOrt(f16, t)
    notes.push(ortRes.note)
  } catch (err) {
    notes.push(`onnx falhou: ${(err as Error).message}`)
    await releaseSessions()
  }
  let own: Awaited<ReturnType<typeof measureGpu>> | null = null
  for (const useF16 of f16 ? [true, false] : [false]) {
    try {
      own = await measureGpu(useF16, t, ortRes?.ref ?? null)
      notes.push(own.note)
      break
    } catch (err) {
      notes.push(`próprio ${useF16 ? 'fp16' : 'fp32'} falhou: ${(err as Error).message}`)
    }
  }

  // O motor próprio ganha empates: no uso real ele ainda economiza margens e a conversão em JS.
  if (own && (!ortRes || own.ms <= ortRes.ms * 1.15)) {
    gpu = own.eng
    engine = 'gpu'
    precision = own.eng.f16 ? 'fp16' : 'fp32'
  } else if (ortRes) {
    own?.eng.destroy()
    engine = 'ort'
    precision = ortRes.p
    await session(1, precision)
  } else {
    // GPU existe mas nenhum dos dois funcionou nela: processador.
    ortEp = 'wasm'
    engine = 'wasm'
    precision = 'fp32'
    await session(1, 'fp32')
  }
  post({ type: 'ready', engine, precision, hint: readyHint(), note: notes.join(' | ') })
}

// ---------------------------------------------------------------- uma foto

async function enhanceOne(id: number, file: File, s: Settings) {
  const t0 = performance.now()
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    const heic = /hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)
    throw new Error(heic ? 'Formato HEIC não é aberto pelo navegador. Use fotos JPEG.' : 'Não consegui abrir esta imagem.')
  }
  const canvases: OffscreenCanvas[] = []
  try {
    const k = poolFactor(s)
    const r = 4 / k // pixels de saída por pixel de entrada da IA
    let scale: number = s.outScale
    const fit = Math.min(
      1,
      Math.sqrt(MAX_OUT_PIXELS / (bmp.width * scale * bmp.height * scale)),
      MAX_OUT_EDGE / (bmp.width * scale),
      MAX_OUT_EDGE / (bmp.height * scale),
    )
    const capped = fit < 1
    scale *= fit
    const W = Math.max(1, Math.round(bmp.width * scale))
    const H = Math.max(1, Math.round(bmp.height * scale))
    const Wm = Math.ceil(W / r)
    const Hm = Math.ceil(H / r)

    // Foto na resolução em que a IA vai trabalhar.
    const src = new OffscreenCanvas(Wm, Hm)
    canvases.push(src)
    const sctx = src.getContext('2d', { willReadFrequently: true })!
    sctx.imageSmoothingQuality = 'high'
    sctx.drawImage(bmp, 0, 0, Wm, Hm)

    const out = new OffscreenCanvas(W, H)
    canvases.push(out)
    const octx = out.getContext('2d')!
    const blend = s.intensity < 0.995
    if (blend) {
      // Fundo: a original no tamanho final; a IA entra por cima com a intensidade escolhida.
      octx.imageSmoothingQuality = 'high'
      octx.drawImage(bmp, 0, 0, W, H)
      octx.globalAlpha = s.intensity
    }
    bmp.close()

    const tileSize = engine === 'gpu' ? gpu!.maxCore : TILE
    const tilesX = Math.ceil(Wm / tileSize)
    const tilesY = Math.ceil(Hm / tileSize)
    const total = tilesX * tilesY
    const tile = new OffscreenCanvas(tileSize * r, tileSize * r)
    canvases.push(tile)
    const tctx = tile.getContext('2d')!
    let done = 0

    /** Coloca o resultado (RGBA, cw·r × ch·r) no lugar dele na foto final. */
    const place = (img: ImageData, x0: number, y0: number) => {
      if (blend) {
        tctx.putImageData(img, 0, 0)
        octx.drawImage(tile, 0, 0, img.width, img.height, x0 * r, y0 * r, img.width, img.height)
      } else {
        octx.putImageData(img, x0 * r, y0 * r)
      }
      done++
      post({ type: 'progress', id, done, total })
    }

    const tAi = performance.now()
    if (engine === 'gpu') {
      // Até 2 pedaços na fila: a GPU já começa o próximo enquanto este é colado no canvas.
      const inflight: { p: Promise<Uint8ClampedArray<ArrayBuffer>>; x0: number; y0: number; cw: number; ch: number }[] = []
      const land = async () => {
        const t = inflight.shift()!
        place(new ImageData(await t.p, t.cw * r, t.ch * r), t.x0, t.y0)
      }
      try {
        for (let ty = 0; ty < tilesY; ty++) {
          for (let tx = 0; tx < tilesX; tx++) {
            if (cancelled.has(id)) throw new Cancelled()
            const x0 = tx * tileSize
            const y0 = ty * tileSize
            const cw = Math.min(tileSize, Wm - x0)
            const ch = Math.min(tileSize, Hm - y0)
            const rx0 = Math.max(0, x0 - PAD)
            const ry0 = Math.max(0, y0 - PAD)
            const rx1 = Math.min(Wm, x0 + cw + PAD)
            const ry1 = Math.min(Hm, y0 + ch + PAD)
            const px = sctx.getImageData(rx0, ry0, rx1 - rx0, ry1 - ry0).data
            const job: TileJob = {
              px,
              rw: rx1 - rx0,
              rh: ry1 - ry0,
              ox: x0 - PAD - rx0,
              oy: y0 - PAD - ry0,
              w: cw + 2 * PAD,
              h: ch + 2 * PAD,
              cx: PAD,
              cy: PAD,
              cw,
              ch,
              k,
            }
            inflight.push({ p: gpu!.run(job), x0, y0, cw, ch })
            if (inflight.length >= 2) await land()
          }
        }
        while (inflight.length) await land()
      } finally {
        for (const t of inflight) t.p.catch(() => {})
      }
    } else {
      const sess = await session(k, precision)
      const OT = IN * r
      const opad = PAD * r
      const input = new Float32Array(3 * IN * IN)
      const plane = IN * IN
      for (let ty = 0; ty < tilesY; ty++) {
        for (let tx = 0; tx < tilesX; tx++) {
          if (cancelled.has(id)) throw new Cancelled()
          const x0 = tx * TILE
          const y0 = ty * TILE
          const cw = Math.min(TILE, Wm - x0)
          const ch = Math.min(TILE, Hm - y0)
          const rx0 = Math.max(0, x0 - PAD)
          const ry0 = Math.max(0, y0 - PAD)
          const rx1 = Math.min(Wm, x0 + TILE + PAD)
          const ry1 = Math.min(Hm, y0 + TILE + PAD)
          const rw = rx1 - rx0
          const px = sctx.getImageData(rx0, ry0, rw, ry1 - ry0).data
          // Monta a entrada (RGB 0..1, NCHW) repetindo a borda fora da foto.
          for (let y = 0; y < IN; y++) {
            const sy = Math.min(ry1 - 1, Math.max(ry0, y0 - PAD + y)) - ry0
            const row = sy * rw
            for (let x = 0; x < IN; x++) {
              const sx = Math.min(rx1 - 1, Math.max(rx0, x0 - PAD + x)) - rx0
              const si = (row + sx) * 4
              const di = y * IN + x
              input[di] = px[si] / 255
              input[plane + di] = px[si + 1] / 255
              input[2 * plane + di] = px[si + 2] / 255
            }
          }

          const res = await sess.run({ input: new ort.Tensor('float32', input, [1, 3, IN, IN]) })
          const o = res.output.data as Float32Array
          const oplane = OT * OT
          const ow = cw * r
          const oh = ch * r
          const img = new ImageData(ow, oh)
          const d = img.data
          for (let y = 0; y < oh; y++) {
            let si = (y + opad) * OT + opad
            let di = y * ow * 4
            for (let x = 0; x < ow; x++, si++, di += 4) {
              d[di] = o[si] * 255 + 0.5
              d[di + 1] = o[oplane + si] * 255 + 0.5
              d[di + 2] = o[2 * oplane + si] * 255 + 0.5
              d[di + 3] = 255
            }
          }
          res.output.dispose()
          place(img, x0, y0)
        }
      }
    }
    const aiMs = performance.now() - tAi

    let blob = await out.convertToBlob({ type: 'image/jpeg', quality: s.jpegQuality })
    if (/jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
      blob = await copyExif(await file.slice(0, 256 * 1024).arrayBuffer(), blob, W, H)
    }
    const stats: Stats = { engine, precision, tiles: total, aiMs, aiW: Wm, aiH: Hm }
    return { blob, width: W, height: H, ms: performance.now() - t0, capped, stats }
  } finally {
    bmp.close()
    // Libera a memória dos canvases grandes já, sem esperar o coletor de lixo.
    for (const c of canvases) c.width = c.height = 0
  }
}

class Cancelled extends Error {}

let queue: Promise<void> = Promise.resolve()

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (m.type === 'cancel') {
    cancelled.add(m.id)
    return
  }
  // Uma coisa de cada vez: a GPU do celular não ganha nada processando duas fotos juntas.
  queue = queue.then(async () => {
    if (m.type === 'init') {
      try {
        await init(m.denoise, m.hint)
      } catch (err) {
        post({ type: 'fatal', message: err instanceof Error ? err.message : String(err) })
      }
      return
    }
    if (m.type === 'process') {
      if (!mixed || mixed.denoise !== m.settings.denoise) {
        await releaseSessions()
        mixWeights(m.settings.denoise)
      }
      try {
        if (cancelled.has(m.id)) throw new Cancelled()
        const r = await enhanceOne(m.id, m.file, m.settings)
        post({ type: 'done', id: m.id, ...r })
      } catch (err) {
        if (err instanceof Cancelled) post({ type: 'error', id: m.id, message: 'cancelada', cancelled: true })
        else post({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) })
      } finally {
        cancelled.delete(m.id)
      }
    }
  })
}
