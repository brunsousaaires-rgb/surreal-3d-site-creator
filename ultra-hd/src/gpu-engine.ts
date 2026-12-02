/// <reference types="@webgpu/types" />
// Motor próprio em WebGPU para a rede do Ultra HD (SRVGGNetCompact do Real-ESRGAN,
// realesr-general-x4v3): 34 convoluções 3×3 com 64 canais, PReLU, PixelShuffle 4×.
//
// Por que não só o onnxruntime: aqui tudo fica na GPU do começo ao fim. A foto entra como
// pixels RGBA (4 bytes), as camadas trocam dados em fp16 sem conversões de layout, e a saída
// já volta como RGBA pronta para o canvas (12× menos dados que float32 + laços em JS).
// O formato das convoluções (quantos pixels/canais cada thread calcula) é medido no próprio
// aparelho e o mais rápido é escolhido; o worker também compara com o onnxruntime e fica com
// o que for melhor.

import { toHalfArray } from './half.ts'

export const SCALE = 4
const FEAT = 64
const NUM_CONV = 32

interface LayerSpec {
  cin: number
  cout: number
  prelu: boolean
}

/** Camadas na ordem dos pesos (scripts/build_model.py): conv0 + PReLU, 32 × (conv + PReLU), conv final. */
const LAYERS: LayerSpec[] = [
  { cin: 3, cout: FEAT, prelu: true },
  ...Array.from({ length: NUM_CONV }, () => ({ cin: FEAT, cout: FEAT, prelu: true })),
  { cin: FEAT, cout: 3 * SCALE * SCALE, prelu: false },
]

/** Formato de trabalho de cada thread/grupo nas convoluções. */
export interface Shape {
  /** pixels por thread na horizontal / vertical */
  px: number
  py: number
  /** blocos de 4 canais de saída por thread */
  ob: number
  /** threads por grupo em x / y (o eixo z cobre todos os canais de saída) */
  wx: number
  wy: number
  /** acumular em f16 (mais rápido) ou f32 (mais preciso); só vale quando a GPU tem f16 */
  acc: 'f16' | 'f32'
}

export const shapeKey = (s: Shape) => `${s.px}x${s.py}o${s.ob}w${s.wx}x${s.wy}${s.acc}`

export function parseShape(key: string): Shape | null {
  const m = /^(\d)x(\d)o(\d)w(\d+)x(\d+)(f16|f32)$/.exec(key)
  if (!m) return null
  const s: Shape = { px: +m[1], py: +m[2], ob: +m[3], wx: +m[4], wy: +m[5], acc: m[6] as Shape['acc'] }
  return CANDIDATES.some((c) => shapeKey(c) === shapeKey({ ...s, acc: 'f16' })) ? s : null
}

/** Formatos testados no aparelho (todos cobrem 16×8 ou 32×4 pixels por grupo). */
const CANDIDATES: Shape[] = [
  { px: 4, py: 1, ob: 4, wx: 4, wy: 8, acc: 'f16' },
  { px: 2, py: 2, ob: 4, wx: 8, wy: 4, acc: 'f16' },
  { px: 4, py: 2, ob: 2, wx: 4, wy: 4, acc: 'f16' },
  { px: 4, py: 2, ob: 4, wx: 4, wy: 4, acc: 'f16' },
  { px: 8, py: 1, ob: 4, wx: 2, wy: 8, acc: 'f16' },
  { px: 4, py: 1, ob: 4, wx: 8, wy: 4, acc: 'f16' },
]

export function candidateShapes(f16: boolean): Shape[] {
  return CANDIDATES.map((s) => ({ ...s, acc: f16 ? 'f16' : 'f32' }))
}

// ---------------------------------------------------------------- pesos

interface PackedLayer {
  /** [bloco de entrada][3×3][bloco de saída] → mat4x4 (coluna = canal de entrada, linha = canal de saída) */
  w: Float32Array
  /** viés (cout) seguido da inclinação do PReLU (cout) */
  ba: Float32Array
}

/** Reorganiza os pesos (float32, layout do weights.bin) para o formato dos shaders. */
export function packWeights(all: Float32Array): PackedLayer[] {
  let off = 0
  const take = (n: number) => all.subarray(off, (off += n))
  const out = LAYERS.map((L) => {
    const cib = Math.ceil(L.cin / 4)
    const cob = L.cout / 4
    const W = take(L.cout * L.cin * 9)
    const B = take(L.cout)
    const A = L.prelu ? take(L.cout) : null
    const w = new Float32Array(cib * 9 * cob * 16)
    for (let icb = 0; icb < cib; icb++)
      for (let tap = 0; tap < 9; tap++)
        for (let ob = 0; ob < cob; ob++)
          for (let i = 0; i < 4; i++) {
            const ic = icb * 4 + i
            if (ic >= L.cin) continue
            for (let o = 0; o < 4; o++) {
              w[((icb * 9 + tap) * cob + ob) * 16 + i * 4 + o] = W[((ob * 4 + o) * L.cin + ic) * 9 + tap]
            }
          }
    const ba = new Float32Array(L.cout * 2)
    ba.set(B, 0)
    if (A) ba.set(A, L.cout)
    return { w, ba }
  })
  if (off !== all.length) throw new Error(`pesos com tamanho inesperado (${all.length}, esperado ${off})`)
  return out
}

// ---------------------------------------------------------------- shaders

function header(f16: boolean) {
  const T = f16 ? 'f16' : 'f32'
  return `${f16 ? 'enable f16;\n' : ''}alias T = ${T};
alias V = vec4<${T}>;
alias M = mat4x4<${T}>;
`
}

/** Convolução 3×3 (padding 1) + viés + PReLU opcional, com memória compartilhada por grupo. */
export function convWgsl(f16: boolean, L: { cib: number; cob: number; prelu: boolean }, s: Shape): string {
  const { px, py, ob, wx, wy } = s
  const wz = L.cob / ob
  if (!Number.isInteger(wz)) throw new Error('formato inválido')
  const TW = wx * px
  const TH = wy * py
  const NT = wx * wy * wz
  const SW = TW + 2
  const SH = TH + 2
  const A = f16 && s.acc === 'f16' ? 'f16' : 'f32'
  const T = f16 ? 'f16' : 'f32'
  const cvt = (e: string) => (A === T ? e : `vec4<${A}>(${e})`)
  const L1: string[] = []
  for (let p = 0; p < py; p++) for (let x = 0; x < px; x++) for (let o = 0; o < ob; o++) L1.push(`  var a_${p}_${x}_${o} = vec4<${A}>();`)

  const C: string[] = []
  for (let ky = 0; ky < 3; ky++) {
    C.push('    {')
    for (let p = 0; p < py; p++)
      for (let j = 0; j < px + 2; j++) C.push(`      let x_${p}_${j} = sIn[(ly + ${p + ky}u) * ${SW}u + lx + ${j}u];`)
    for (let kx = 0; kx < 3; kx++) {
      C.push('      {')
      for (let o = 0; o < ob; o++) {
        C.push(`        let m_${o} = sW[${(ky * 3 + kx) * L.cob}u + oz + ${o}u];`)
        for (let p = 0; p < py; p++)
          for (let x = 0; x < px; x++) C.push(`        a_${p}_${x}_${o} += ${cvt(`m_${o} * x_${p}_${x + kx}`)};`)
      }
      C.push('      }')
    }
    C.push('    }')
  }

  const E: string[] = []
  for (let p = 0; p < py; p++)
    for (let x = 0; x < px; x++)
      for (let o = 0; o < ob; o++) {
        E.push(`  {
    let gx = gx0 + lx + ${x}u;
    let gy = gy0 + ly + ${p}u;
    if (gx < w && gy < h) {
      var v = a_${p}_${x}_${o} + vec4<${A}>(ba[oz + ${o}u]);
${L.prelu ? `      v = max(v, vec4<${A}>()) + vec4<${A}>(ba[${L.cob}u + oz + ${o}u]) * min(v, vec4<${A}>());\n` : ''}      dst[(oz + ${o}u) * plane + gy * w + gx] = V(v);
    }
  }`)
      }

  return `${header(f16)}
struct Dims { w: u32, h: u32, a: u32, b: u32 }
@group(0) @binding(0) var<storage, read> src: array<V>;
@group(0) @binding(1) var<storage, read_write> dst: array<V>;
@group(0) @binding(2) var<storage, read> wt: array<M>;
@group(0) @binding(3) var<storage, read> ba: array<V>;
@group(0) @binding(4) var<uniform> dims: Dims;

var<workgroup> sIn: array<V, ${SW * SH}>;
var<workgroup> sW: array<M, ${9 * L.cob}>;

@compute @workgroup_size(${wx}, ${wy}, ${wz})
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let w = dims.w;
  let h = dims.h;
  let plane = w * h;
  let gx0 = wg.x * ${TW}u;
  let gy0 = wg.y * ${TH}u;
  let lx = lid.x * ${px}u;
  let ly = lid.y * ${py}u;
  let oz = lid.z * ${ob}u;
${L1.join('\n')}
  for (var icb = 0u; icb < ${L.cib}u; icb++) {
    for (var i = li; i < ${SW * SH}u; i += ${NT}u) {
      let yy = i / ${SW}u;
      let xx = i - yy * ${SW}u;
      let gx = i32(gx0 + xx) - 1;
      let gy = i32(gy0 + yy) - 1;
      var v = V();
      if (gx >= 0 && gy >= 0 && gx < i32(w) && gy < i32(h)) {
        v = src[icb * plane + u32(gy) * w + u32(gx)];
      }
      sIn[i] = v;
    }
    for (var i = li; i < ${9 * L.cob}u; i += ${NT}u) {
      sW[i] = wt[icb * ${9 * L.cob}u + i];
    }
    workgroupBarrier();
${C.join('\n')}
    workgroupBarrier();
  }
${E.join('\n')}
}
`
}

/** Pixels RGBA8 do recorte da foto → entrada RGB0 do tamanho do pedaço (borda repetida). */
function unpackWgsl(f16: boolean) {
  return `${header(f16)}
struct U { w: u32, h: u32, rw: u32, rh: u32, ox: i32, oy: i32, a: u32, b: u32 }
@group(0) @binding(0) var<storage, read> px: array<u32>;
@group(0) @binding(1) var<storage, read_write> dst: array<V>;
@group(0) @binding(2) var<uniform> u: U;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= u.w || g.y >= u.h) { return; }
  let sx = u32(clamp(u.ox + i32(g.x), 0, i32(u.rw) - 1));
  let sy = u32(clamp(u.oy + i32(g.y), 0, i32(u.rh) - 1));
  let c = unpack4x8unorm(px[sy * u.rw + sx]);
  dst[g.y * u.w + g.x] = V(vec4<f32>(c.xyz, 0.0));
}
`
}

/** Atalho (entrada repetida 4×4) + PixelShuffle + limite 0..1 + média k×k → RGBA8 do miolo do pedaço. */
function finishWgsl(f16: boolean) {
  return `${header(f16)}
struct F { w: u32, h: u32, cx: u32, cy: u32, ow: u32, oh: u32, k: u32, a: u32 }
@group(0) @binding(0) var<storage, read> feat: array<V>;
@group(0) @binding(1) var<storage, read> x: array<V>;
@group(0) @binding(2) var<storage, read_write> outpx: array<u32>;
@group(0) @binding(3) var<uniform> u: F;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= u.ow || g.y >= u.oh) { return; }
  let ux = g.x * u.k;
  let uy = g.y * u.k;
  let ix = u.cx + ux / 4u;
  let iy = u.cy + uy / 4u;
  let jx = ux % 4u;
  let jy = uy % 4u;
  let p = iy * u.w + ix;
  let plane = u.w * u.h;
  let base = vec4<f32>(x[p]);
  var rgb = vec3<f32>();
  for (var c = 0u; c < 3u; c++) {
    var s = 0.0;
    for (var i = 0u; i < u.k; i++) {
      let v = clamp(vec4<f32>(feat[(c * 4u + jy + i) * plane + p]) + base[c], vec4<f32>(0.0), vec4<f32>(1.0));
      for (var j = 0u; j < u.k; j++) {
        s += v[jx + j];
      }
    }
    rgb[c] = s;
  }
  outpx[g.y * u.ow + g.x] = pack4x8unorm(vec4<f32>(rgb / f32(u.k * u.k), 1.0));
}
`
}

// ---------------------------------------------------------------- motor

export interface TileJob {
  /** pixels RGBA do recorte lido da foto (rw × rh) */
  px: Uint8ClampedArray
  rw: number
  rh: number
  /** posição do canto do pedaço em relação ao recorte (negativa na borda da foto) */
  ox: number
  oy: number
  /** tamanho do pedaço que entra na IA (miolo + margens) */
  w: number
  h: number
  /** miolo a devolver, em coordenadas do pedaço */
  cx: number
  cy: number
  cw: number
  ch: number
  /** média k×k depois do 4×: 1 → 4×, 2 → 2×, 4 → mesmo tamanho */
  k: 1 | 2 | 4
}

interface ConvPipe {
  pipe: GPUComputePipeline
  tw: number
  th: number
}

const RO = 'read-only-storage' as const

export class GpuEngine {
  readonly device: GPUDevice
  readonly f16: boolean
  /** maior pedaço aceito (miolo + margens) */
  readonly maxIn: number
  readonly maxCore: number
  shape: Shape | null = null
  lost: string | null = null

  private bufPx: GPUBuffer
  private bufX: GPUBuffer
  private bufA: GPUBuffer
  private bufB: GPUBuffer
  private bufOut: GPUBuffer
  private uConv: GPUBuffer
  private uUnpack: GPUBuffer
  private uFinish: GPUBuffer
  private layerBufs: { w: GPUBuffer; ba: GPUBuffer }[]
  private convLayout: GPUBindGroupLayout
  private unpackPipe!: GPUComputePipeline
  private finishPipe!: GPUComputePipeline
  private unpackBind!: GPUBindGroup
  private finishBind!: GPUBindGroup
  private layerBinds: GPUBindGroup[] = []
  private convPipes: ConvPipe[] = [] // por camada
  private staging: GPUBuffer[] = []
  private stagingSize: number
  private destroyed = false

  private constructor(device: GPUDevice, f16: boolean, maxCore: number, pad: number) {
    this.device = device
    this.f16 = f16
    this.maxCore = maxCore
    this.maxIn = maxCore + 2 * pad
    const vec = f16 ? 8 : 16
    const mat = f16 ? 32 : 64
    const S = GPUBufferUsage.STORAGE
    const D = GPUBufferUsage.COPY_DST
    const n = this.maxIn * this.maxIn
    const buf = (size: number, usage: number) => device.createBuffer({ size: Math.ceil(size / 16) * 16, usage })
    this.bufPx = buf(n * 4, S | D)
    this.bufX = buf(n * vec, S)
    this.bufA = buf((FEAT / 4) * n * vec, S)
    this.bufB = buf((FEAT / 4) * n * vec, S)
    this.stagingSize = (maxCore * SCALE) ** 2 * 4
    this.bufOut = buf(this.stagingSize, S | GPUBufferUsage.COPY_SRC)
    this.uConv = buf(16, GPUBufferUsage.UNIFORM | D)
    this.uUnpack = buf(32, GPUBufferUsage.UNIFORM | D)
    this.uFinish = buf(32, GPUBufferUsage.UNIFORM | D)
    this.layerBufs = LAYERS.map((L) => ({
      w: buf(Math.ceil(L.cin / 4) * 9 * (L.cout / 4) * mat, S | D),
      ba: buf(L.cout * 2 * (vec / 4), S | D),
    }))
    this.convLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: RO } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: RO } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: RO } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      ],
    })
    // Camada 0: X → A; camadas 1..32 alternam A ↔ B (a 32 termina em A); a final: A → B.
    this.layerBinds = LAYERS.map((_, l) => {
      const [src, dst] = l === 0 ? [this.bufX, this.bufA] : l === LAYERS.length - 1 ? [this.bufA, this.bufB] : l % 2 ? [this.bufA, this.bufB] : [this.bufB, this.bufA]
      return device.createBindGroup({
        layout: this.convLayout,
        entries: [
          { binding: 0, resource: { buffer: src } },
          { binding: 1, resource: { buffer: dst } },
          { binding: 2, resource: { buffer: this.layerBufs[l].w } },
          { binding: 3, resource: { buffer: this.layerBufs[l].ba } },
          { binding: 4, resource: { buffer: this.uConv } },
        ],
      })
    })
    device.lost.then((info) => {
      if (!this.destroyed) this.lost = info.message || 'a GPU foi reiniciada'
    })
  }

  /** Cria o motor num GPUDevice próprio. `maxCore`: miolo máximo do pedaço; `pad`: margem. */
  static async create(adapter: GPUAdapter, opts: { f16: boolean; maxCore: number; pad: number }): Promise<GpuEngine> {
    const lim = adapter.limits
    const device = await adapter.requestDevice({
      requiredFeatures: opts.f16 ? ['shader-f16'] : [],
      requiredLimits: {
        maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize,
        maxBufferSize: lim.maxBufferSize,
        maxComputeWorkgroupStorageSize: lim.maxComputeWorkgroupStorageSize,
        maxComputeInvocationsPerWorkgroup: lim.maxComputeInvocationsPerWorkgroup,
      },
    })
    const e = new GpuEngine(device, opts.f16, opts.maxCore, opts.pad)
    await e.buildFixed()
    return e
  }

  private async pipeline(code: string, layout: GPUBindGroupLayout | 'auto'): Promise<GPUComputePipeline> {
    const module = this.device.createShaderModule({ code })
    return this.device.createComputePipelineAsync({
      layout: layout === 'auto' ? 'auto' : this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module, entryPoint: 'main' },
    })
  }

  private async buildFixed() {
    const d = this.device
    this.unpackPipe = await this.pipeline(unpackWgsl(this.f16), 'auto')
    this.finishPipe = await this.pipeline(finishWgsl(this.f16), 'auto')
    this.unpackBind = d.createBindGroup({
      layout: this.unpackPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.bufPx } },
        { binding: 1, resource: { buffer: this.bufX } },
        { binding: 2, resource: { buffer: this.uUnpack } },
      ],
    })
    this.finishBind = d.createBindGroup({
      layout: this.finishPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.bufB } },
        { binding: 1, resource: { buffer: this.bufX } },
        { binding: 2, resource: { buffer: this.bufOut } },
        { binding: 3, resource: { buffer: this.uFinish } },
      ],
    })
  }

  /** Compila as convoluções no formato pedido (lança erro se a GPU não aceitar). */
  async setShape(s: Shape) {
    const cache = new Map<string, Promise<ConvPipe>>()
    const pipes = await Promise.all(
      LAYERS.map((L) => {
        const spec = { cib: Math.ceil(L.cin / 4), cob: L.cout / 4, prelu: L.prelu }
        const key = `${spec.cib}-${spec.cob}-${spec.prelu}`
        let p = cache.get(key)
        if (!p) {
          p = this.pipeline(convWgsl(this.f16, spec, s), this.convLayout).then((pipe) => ({ pipe, tw: s.wx * s.px, th: s.wy * s.py }))
          cache.set(key, p)
        }
        return p
      }),
    )
    this.convPipes = pipes
    this.shape = s
  }

  /** Pesos já misturados (float32, layout do weights.bin). */
  setWeights(all: Float32Array) {
    const packed = packWeights(all)
    packed.forEach((p, l) => {
      const w = this.f16 ? toHalfArray(p.w) : p.w
      const ba = this.f16 ? toHalfArray(p.ba) : p.ba
      this.device.queue.writeBuffer(this.layerBufs[l].w, 0, w)
      this.device.queue.writeBuffer(this.layerBufs[l].ba, 0, ba)
    })
  }

  /**
   * Processa um pedaço. Pode chamar de novo antes do anterior terminar: a GPU executa na
   * ordem e cada pedaço tem seu buffer de leitura. Devolve RGBA (cw·r × ch·r, r = 4/k).
   */
  async run(t: TileJob): Promise<Uint8ClampedArray<ArrayBuffer>> {
    if (this.lost) throw new Error(`A GPU parou (${this.lost}).`)
    if (!this.shape) throw new Error('motor sem formato')
    if (t.w > this.maxIn || t.h > this.maxIn || t.cw > this.maxCore || t.ch > this.maxCore) throw new Error('pedaço grande demais')
    const d = this.device
    const r = SCALE / t.k
    const ow = t.cw * r
    const oh = t.ch * r
    const bytes = ow * oh * 4

    d.queue.writeBuffer(this.bufPx, 0, t.px.buffer, t.px.byteOffset, t.px.byteLength)
    d.queue.writeBuffer(this.uConv, 0, new Uint32Array([t.w, t.h, 0, 0]))
    d.queue.writeBuffer(this.uUnpack, 0, new Int32Array([t.w, t.h, t.rw, t.rh, t.ox, t.oy, 0, 0]))
    d.queue.writeBuffer(this.uFinish, 0, new Uint32Array([t.w, t.h, t.cx, t.cy, ow, oh, t.k, 0]))

    const enc = d.createCommandEncoder()
    const pass = enc.beginComputePass()
    pass.setPipeline(this.unpackPipe)
    pass.setBindGroup(0, this.unpackBind)
    pass.dispatchWorkgroups(Math.ceil(t.w / 8), Math.ceil(t.h / 8))
    for (let l = 0; l < LAYERS.length; l++) {
      const c = this.convPipes[l]
      pass.setPipeline(c.pipe)
      pass.setBindGroup(0, this.layerBinds[l])
      pass.dispatchWorkgroups(Math.ceil(t.w / c.tw), Math.ceil(t.h / c.th))
    }
    pass.setPipeline(this.finishPipe)
    pass.setBindGroup(0, this.finishBind)
    pass.dispatchWorkgroups(Math.ceil(ow / 8), Math.ceil(oh / 8))
    pass.end()
    const st = this.staging.pop() ?? d.createBuffer({ size: this.stagingSize, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
    enc.copyBufferToBuffer(this.bufOut, 0, st, 0, bytes)
    d.queue.submit([enc.finish()])
    try {
      await st.mapAsync(GPUMapMode.READ, 0, bytes)
    } catch (err) {
      st.destroy()
      throw new Error(this.lost ? `A GPU parou (${this.lost}).` : `Falha ao ler o resultado da GPU (${(err as Error).message}).`)
    }
    const out = new Uint8ClampedArray(bytes)
    out.set(new Uint8Array(st.getMappedRange(0, bytes)))
    st.unmap()
    if (this.destroyed) st.destroy()
    else this.staging.push(st)
    return out
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.device.destroy()
  }
}
