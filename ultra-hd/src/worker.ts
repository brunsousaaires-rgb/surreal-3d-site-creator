/// <reference lib="webworker" />
// Todo o processamento roda aqui, fora da tela, para a interface não travar.
// A IA roda na GPU do aparelho (WebGPU); nenhuma foto sai do celular.

import * as ort from 'onnxruntime-web/webgpu'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { copyExif } from './exif'
import { poolFactor, type FromWorker, type Precision, type Settings, type ToWorker } from './protocol'

declare const self: DedicatedWorkerGlobalScope

/** Pedaço da foto (na resolução de entrada da IA) processado por vez. */
const TILE = 320
/** Margem extra em volta de cada pedaço, descartada depois, para não aparecer emenda. */
const PAD = 16
const IN = TILE + PAD * 2
/** Limite da foto final para não estourar a memória do celular. */
const MAX_OUT_PIXELS = 64e6
const MAX_OUT_EDGE = 16384

const MODEL_DIR = `${import.meta.env.BASE_URL}model/`

ort.env.wasm.wasmPaths = { wasm: wasmUrl }
// GitHub Pages não manda os cabeçalhos de isolamento; sem eles não há threads no WASM.
ort.env.wasm.numThreads = 1
ort.env.logLevel = 'error'

let backend: 'webgpu' | 'wasm' = 'wasm'
let precision: Precision = 'fp32'
let weightsStrong: Float32Array | null = null
let weightsSoft: Float32Array | null = null
let mixed: { denoise: number; f32: Uint8Array; f16: Uint8Array | null } | null = null
const sessions = new Map<string, Promise<ort.InferenceSession>>()
const cancelled = new Set<number>()
const graphs = new Map<string, Promise<Uint8Array>>()

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer)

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

// float32 → float16 (bits), com arredondamento para o mais próximo.
const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)
function toHalf(v: number): number {
  f32[0] = v
  const x = u32[0]
  const sign = (x >>> 16) & 0x8000
  const exp = (x >>> 23) & 0xff
  let mant = x & 0x7fffff
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0)
  let e = exp - 127 + 15
  if (e >= 0x1f) return sign | 0x7c00
  if (e <= 0) {
    if (e < -10) return sign
    mant |= 0x800000
    const shift = 14 - e
    let half = mant >>> shift
    if ((mant >>> (shift - 1)) & 1) half++
    return sign | half
  }
  let half = (e << 10) | (mant >>> 13)
  if (mant & 0x1000) half++
  return sign | half
}

/** Mistura os dois conjuntos de pesos (como o "denoise strength" do Real-ESRGAN). */
function mixWeights(denoise: number) {
  if (mixed && mixed.denoise === denoise) return mixed
  const a = Math.min(1, Math.max(0, denoise))
  const s = weightsStrong!
  const w = weightsSoft!
  const out = new Float32Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = a * s[i] + (1 - a) * w[i]
  let f16: Uint8Array | null = null
  if (backend === 'webgpu') {
    const h = new Uint16Array(out.length)
    for (let i = 0; i < out.length; i++) h[i] = toHalf(out[i])
    f16 = new Uint8Array(h.buffer)
  }
  mixed = { denoise, f32: new Uint8Array(out.buffer), f16 }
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
    s = (async () => {
      const g = await graph(`ultrahd-k${k}${p === 'fp16' ? '-f16' : ''}.onnx`)
      return ort.InferenceSession.create(g, {
        executionProviders: [backend],
        externalData: [{ path: 'weights.bin', data: p === 'fp16' ? m.f16! : m.f32 }],
        freeDimensionOverrides: { h: IN, w: IN },
        graphOptimizationLevel: 'all',
      })
    })()
    sessions.set(key, s)
    s.catch(() => sessions.delete(key))
  }
  return s
}

/** Pedaço de teste com textura, bordas e gradiente, para conferir a precisão fp16. */
function testTile(): Float32Array {
  const t = new Float32Array(3 * IN * IN)
  let seed = 12345
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
  for (let c = 0; c < 3; c++)
    for (let y = 0; y < IN; y++)
      for (let x = 0; x < IN; x++) {
        const base = ((x >> 5) + (y >> 5)) % 2 ? 0.75 : 0.25
        t[c * IN * IN + y * IN + x] = Math.min(1, Math.max(0, base * 0.6 + (x / IN) * 0.3 + (rnd() - 0.5) * 0.15 + c * 0.03))
      }
  return t
}

async function runOnce(s: ort.InferenceSession, input: Float32Array): Promise<{ out: Float32Array; ms: number }> {
  const t = performance.now()
  const r = await s.run({ input: new ort.Tensor('float32', input, [1, 3, IN, IN]) })
  const out = (r.output.data as Float32Array).slice()
  r.output.dispose()
  return { out, ms: performance.now() - t }
}

/** Usa fp16 (≈2× mais rápido em celular) só se o resultado bater com fp32. */
async function calibrate(): Promise<{ p: Precision; note?: string }> {
  const input = testTile()
  const s32 = await session(4, 'fp32')
  let s16: ort.InferenceSession
  try {
    s16 = await session(4, 'fp16')
  } catch {
    return { p: 'fp32', note: 'fp16 indisponível' }
  }
  await runOnce(s32, input)
  await runOnce(s16, input)
  const a = await runOnce(s32, input)
  const b = await runOnce(s16, input)
  let maxDiff = 0
  for (let i = 0; i < a.out.length; i++) {
    const d = Math.abs(a.out[i] - b.out[i])
    if (!(d <= maxDiff)) maxDiff = Number.isNaN(d) ? Infinity : d
  }
  const note = `fp32 ${a.ms.toFixed(0)} ms, fp16 ${b.ms.toFixed(0)} ms, dif ${maxDiff.toFixed(4)}`
  const p: Precision = maxDiff < 0.03 && b.ms < a.ms * 0.95 ? 'fp16' : 'fp32'
  // Libera da GPU a versão que perdeu.
  const loser = `4-${p === 'fp16' ? 'fp32' : 'fp16'}`
  const s = sessions.get(loser)
  sessions.delete(loser)
  await (await s)?.release()
  return { p, note }
}

async function init(denoise: number, hint?: Precision) {
  post({ type: 'status', message: 'Verificando a GPU…' })
  backend = 'wasm'
  let f16Support = false
  try {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    if (adapter) {
      backend = 'webgpu'
      f16Support = adapter.features.has('shader-f16')
    }
  } catch {
    /* sem WebGPU */
  }
  if (backend === 'webgpu') ort.env.webgpu.powerPreference = 'high-performance'

  if (!weightsStrong || !weightsSoft) {
    post({ type: 'status', message: 'Baixando a IA (≈10 MB, só na primeira vez)…' })
    const [s, w] = await Promise.all([fetchBytes('weights-strong.bin'), fetchBytes('weights-soft.bin')])
    weightsStrong = new Float32Array(s.buffer, s.byteOffset, s.byteLength / 4)
    weightsSoft = new Float32Array(w.buffer, w.byteOffset, w.byteLength / 4)
  }
  await releaseSessions()
  mixed = null
  mixWeights(denoise)

  post({ type: 'status', message: 'Preparando a IA na GPU…' })
  let note: string | undefined
  if (backend === 'webgpu' && f16Support) {
    if (hint) precision = hint
    else ({ p: precision, note } = await calibrate())
  } else {
    precision = 'fp32'
    if (backend === 'webgpu') note = 'GPU sem fp16'
  }
  // Já deixa o modelo mais comum compilado.
  await session(2, precision)
  post({ type: 'ready', backend, precision, note })
}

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
    }
    bmp.close()

    const sess = await session(k, precision)
    const tilesX = Math.ceil(Wm / TILE)
    const tilesY = Math.ceil(Hm / TILE)
    const total = tilesX * tilesY
    const OT = IN * r
    const opad = PAD * r
    const input = new Float32Array(3 * IN * IN)
    const plane = IN * IN
    const tile = new OffscreenCanvas(TILE * r, TILE * r)
    canvases.push(tile)
    const tctx = tile.getContext('2d')!
    let done = 0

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

        if (blend) {
          tctx.putImageData(img, 0, 0)
          octx.globalAlpha = s.intensity
          octx.drawImage(tile, 0, 0, ow, oh, x0 * r, y0 * r, ow, oh)
        } else {
          octx.putImageData(img, x0 * r, y0 * r)
        }
        done++
        post({ type: 'progress', id, done, total })
      }
    }

    let blob = await out.convertToBlob({ type: 'image/jpeg', quality: s.jpegQuality })
    if (/jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
      blob = await copyExif(await file.slice(0, 256 * 1024).arrayBuffer(), blob, W, H)
    }
    return { blob, width: W, height: H, ms: performance.now() - t0, capped }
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
        await init(m.denoise, m.precision)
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
