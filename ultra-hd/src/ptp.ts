// PTP (protocolo de câmeras) pelo cabo USB, via WebUSB, com as extensões da Sony
// para o modo "PC Remoto". Baseado no comportamento do libgphoto2 (camlibs/ptp2).
//
// Fluxo de captura vinculada com câmeras Sony:
//   1. OpenSession, depois o "aperto de mão" SDIO (0x9201 fases 1 e 2, 0x9202, 0x9201 fase 3).
//   2. Lê a lista de propriedades (0x9209) em intervalos curtos. Quando a 0xD215
//      ("objeto na memória") passa de 0x8000, há uma foto nova esperando no handle 0xFFFFC001.
//   3. GetObjectInfo + GetObject nesse handle. Repete enquanto houver (RAW+JPEG = 2 arquivos).

const T_COMMAND = 1
const T_DATA = 2
const T_RESPONSE = 3
const T_EVENT = 4

export const OP = {
  GetDeviceInfo: 0x1001,
  OpenSession: 0x1002,
  CloseSession: 0x1003,
  GetObjectInfo: 0x1008,
  GetObject: 0x1009,
  SonySdioConnect: 0x9201,
  SonyGetExtDeviceInfo: 0x9202,
  SonyGetAllExtDevicePropInfo: 0x9209,
} as const

export const RC = {
  OK: 0x2001,
  DeviceBusy: 0x2019,
  SessionAlreadyOpen: 0x201e,
} as const

export const SONY = {
  vendorId: 0x054c,
  vendorExtension: 0x11,
  objectInMemory: 0xd215,
  capturedHandle: 0xffffc001,
  evObjectAdded: 0xc201,
  evPropChanged: 0xc203,
  protocol300: 0x12c,
} as const

export const FORMAT_JPEG = 0x3801

const CHUNK = 1 << 20 // leitura em blocos de 1 MiB

export class PtpError extends Error {
  code: number | undefined
  constructor(message: string, code?: number) {
    super(message)
    this.code = code
  }
}

export const hex = (n: number, w = 4) => `0x${n.toString(16).padStart(w, '0')}`

/** Leitor little-endian com os tipos de dado do PTP. */
export class Reader {
  dv: DataView
  off: number
  constructor(buf: Uint8Array, off = 0) {
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    this.off = off
  }
  get left() {
    return this.dv.byteLength - this.off
  }
  need(n: number) {
    if (this.left < n) throw new PtpError('dados PTP truncados')
  }
  u8() {
    this.need(1)
    return this.dv.getUint8(this.off++)
  }
  u16() {
    this.need(2)
    const v = this.dv.getUint16(this.off, true)
    this.off += 2
    return v
  }
  u32() {
    this.need(4)
    const v = this.dv.getUint32(this.off, true)
    this.off += 4
    return v
  }
  skip(n: number) {
    this.need(n)
    this.off += n
  }
  /** String PTP: 1 byte com o nº de caracteres UTF-16 (incluindo o \0), depois os caracteres. */
  str() {
    const n = this.u8()
    if (!n) return ''
    this.need(n * 2)
    let s = ''
    for (let i = 0; i < n; i++) {
      const c = this.dv.getUint16(this.off + i * 2, true)
      if (c) s += String.fromCharCode(c)
    }
    this.off += n * 2
    return s
  }
  arrU16() {
    const n = this.u32()
    this.need(n * 2)
    const out: number[] = []
    for (let i = 0; i < n; i++) out.push(this.u16())
    return out
  }
  /** Lê um valor do tipo PTP `type`; devolve número quando couber, senão null. */
  value(type: number): number | string | null {
    switch (type) {
      case 0x0001:
        this.need(1)
        return this.dv.getInt8(this.off++)
      case 0x0002:
        return this.u8()
      case 0x0003: {
        const v = this.u16()
        return v >= 0x8000 ? v - 0x10000 : v
      }
      case 0x0004:
        return this.u16()
      case 0x0005:
        return this.u32() | 0
      case 0x0006:
        return this.u32()
      case 0x0007:
      case 0x0008:
        this.skip(8)
        return null
      case 0x0009:
      case 0x000a:
        this.skip(16)
        return null
      case 0xffff:
        return this.str()
    }
    if (type & 0x4000) {
      const n = this.u32()
      const size = [0, 1, 1, 2, 2, 4, 4, 8, 8, 16, 16][type & 0xff]
      if (!size) throw new PtpError(`tipo de array desconhecido ${hex(type)}`)
      this.skip(n * size)
      return null
    }
    throw new PtpError(`tipo de dado desconhecido ${hex(type)}`)
  }
}

export interface DeviceInfo {
  vendorExtension: number
  manufacturer: string
  model: string
  version: string
  serial: string
  operations: Set<number>
}

export function parseDeviceInfo(d: Uint8Array): DeviceInfo {
  const r = new Reader(d)
  r.u16() // StandardVersion
  const vendorExtension = r.u32()
  r.u16() // VendorExtensionVersion
  r.str() // VendorExtensionDesc
  r.u16() // FunctionalMode
  const operations = new Set(r.arrU16())
  r.arrU16() // Events
  r.arrU16() // DeviceProperties
  r.arrU16() // CaptureFormats
  r.arrU16() // ImageFormats
  const manufacturer = r.str()
  const model = r.str()
  const version = r.str()
  const serial = r.left > 0 ? r.str() : ''
  return { vendorExtension, manufacturer, model, version, serial, operations }
}

export interface ObjectInfo {
  format: number
  size: number
  width: number
  height: number
  filename: string
  captureDate: string
}

export function parseObjectInfo(d: Uint8Array): ObjectInfo {
  const r = new Reader(d)
  r.u32() // StorageID
  const format = r.u16()
  r.u16() // ProtectionStatus
  const size = r.u32()
  r.u16() // ThumbFormat
  r.u32() // ThumbCompressedSize
  r.u32() // ThumbPixWidth
  r.u32() // ThumbPixHeight
  const width = r.u32()
  const height = r.u32()
  r.u32() // ImageBitDepth
  r.u32() // ParentObject
  r.u16() // AssociationType
  r.u32() // AssociationDesc
  r.u32() // SequenceNumber
  const filename = r.str()
  const captureDate = r.left > 0 ? r.str() : ''
  return { format, size, width, height, filename, captureDate }
}

/**
 * Procura uma propriedade na resposta do 0x9209 (lista de propriedades da Sony).
 * Formato por propriedade (ptp_unpack_Sony_DPD do libgphoto2):
 *   código u16, tipo u16, getset u8, habilitada u8, padrão, atual, formflag u8,
 *   faixa (mín, máx, passo) ou enumeração (u16 n + valores), e em Sonys novas
 *   uma segunda enumeração logo em seguida (u16 n < 0x200 + valores).
 */
export function findSonyProp(d: Uint8Array, code: number): { value: number | string | null; count: number } | null {
  if (d.byteLength <= 8) return null
  const r = new Reader(d, 8) // nº de entradas (u32) + 0 (u32)
  let count = 0
  while (r.left >= 6) {
    const pcode = r.u16()
    const type = r.u16()
    r.u8() // getset
    r.u8() // habilitada
    r.value(type) // padrão
    if (type === 0xffff && r.left === 0) return pcode === code ? { value: '', count } : null
    const current = r.value(type)
    count++
    if (pcode === code) return { value: current, count }
    if (r.left < 1) break
    const form = r.u8()
    if (form === 1) {
      r.value(type)
      r.value(type)
      r.value(type)
    } else if (form === 2) {
      const n = r.u16()
      for (let i = 0; i < n; i++) r.value(type)
    }
    if (r.left >= 2) {
      const next = r.dv.getUint16(r.off, true)
      if (next < 0x200 && form === 2) {
        r.u16()
        for (let i = 0; i < next; i++) r.value(type)
      }
    }
  }
  return null
}

export interface PtpResponse {
  code: number
  params: number[]
  data?: Uint8Array
}

export interface TransactionOptions {
  /** A operação devolve dados (fase de dados câmera→celular). */
  dataIn?: boolean
  onProgress?: (got: number, total: number) => void
}

/**
 * O que é comum a qualquer meio (cabo USB ou Wi-Fi): numeração das transações e uma
 * operação por vez. Cada meio só implementa como uma operação vai e volta.
 */
export abstract class PtpTransport {
  closed = false
  log: (msg: string) => void
  private tid = 0
  private lock: Promise<unknown> = Promise.resolve()

  constructor(log: (msg: string) => void = () => {}) {
    this.log = log
  }

  abstract open(): Promise<void>
  abstract close(): Promise<void>
  /** Escuta os eventos da câmera até fechar. */
  abstract listenEvents(onEvent: (code: number, params: number[]) => void): Promise<void>
  protected abstract exchange(code: number, params: number[], tid: number, opts: TransactionOptions): Promise<PtpResponse>

  /** Executa uma operação PTP (uma de cada vez, na ordem em que foram pedidas). */
  transaction(code: number, params: number[] = [], opts: TransactionOptions = {}): Promise<PtpResponse> {
    const run = async (): Promise<PtpResponse> => {
      if (this.closed) throw new PtpError('conexão fechada')
      const tid = code === OP.OpenSession ? 0 : ++this.tid
      return this.exchange(code, params, tid, opts)
    }
    const p = this.lock.then(run, run)
    this.lock = p.catch(() => {})
    return p
  }

  /** Mesmo que transaction, mas exige resposta OK. */
  async call(code: number, params: number[] = [], opts: TransactionOptions = {}) {
    const r = await this.transaction(code, params, opts)
    if (r.code !== RC.OK) throw new PtpError(`operação ${hex(code)} respondeu ${hex(r.code)}`, r.code)
    return r
  }
}

/** Uma câmera PTP aberta pelo WebUSB. */
export class PtpUsb extends PtpTransport {
  device: USBDevice
  private epIn = 0
  private epOut = 0
  private epInt = 0
  private intPacket = 64
  private packet = 512
  private ifaceNum = 0
  private pending: Uint8Array | null = null

  constructor(device: USBDevice, log?: (msg: string) => void) {
    super(log)
    this.device = device
  }

  async open() {
    const d = this.device
    if (!d.opened) await d.open()
    if (!d.configuration) await d.selectConfiguration(1)
    const config = d.configuration
    if (!config) throw new PtpError('A câmera não tem configuração USB.')
    let chosen: { iface: USBInterface; alt: USBAlternateInterface } | null = null
    for (const iface of config.interfaces) {
      for (const alt of iface.alternates) {
        const bulk = alt.endpoints.filter((e) => e.type === 'bulk')
        if (bulk.length < 2) continue
        if (alt.interfaceClass === 6 || (!chosen && alt.interfaceClass === 0xff)) chosen = { iface, alt }
      }
    }
    if (!chosen) throw new PtpError('A câmera não está no modo PTP (PC Remoto).')
    this.ifaceNum = chosen.iface.interfaceNumber
    await d.claimInterface(this.ifaceNum)
    if (chosen.alt.alternateSetting !== 0) await d.selectAlternateInterface(this.ifaceNum, chosen.alt.alternateSetting)
    for (const e of chosen.alt.endpoints) {
      if (e.type === 'bulk' && e.direction === 'in') {
        this.epIn = e.endpointNumber
        this.packet = e.packetSize || 512
      } else if (e.type === 'bulk' && e.direction === 'out') this.epOut = e.endpointNumber
      else if (e.type === 'interrupt' && e.direction === 'in') {
        this.epInt = e.endpointNumber
        this.intPacket = e.packetSize || 64
      }
    }
    this.log(
      `USB: ${hex(d.vendorId)}:${hex(d.productId)} interface ${this.ifaceNum} classe ${chosen.alt.interfaceClass} ` +
        `in ${this.epIn} out ${this.epOut} int ${this.epInt} pacote ${this.packet}`,
    )
  }

  async close() {
    this.closed = true
    try {
      await this.device.releaseInterface(this.ifaceNum)
    } catch {
      /* já solta */
    }
    try {
      await this.device.close()
    } catch {
      /* já fechada */
    }
  }

  private async read(max: number): Promise<Uint8Array> {
    if (this.pending) {
      const p = this.pending
      this.pending = null
      return p
    }
    for (;;) {
      const r = await this.device.transferIn(this.epIn, max)
      if (r.status === 'stall') {
        await this.device.clearHalt('in', this.epIn)
        throw new PtpError('a câmera travou a transferência (stall)')
      }
      if (r.status === 'babble') throw new PtpError('a câmera mandou mais dados que o esperado')
      // Pacote vazio (ZLP) só marca o fim de uma transferência múltipla do tamanho do pacote.
      if (r.data && r.data.byteLength > 0) return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength)
    }
  }

  private roundUp(n: number) {
    return Math.max(this.packet, Math.ceil(n / this.packet) * this.packet)
  }

  private async sendCommand(code: number, params: number[], tid: number) {
    const buf = new ArrayBuffer(12 + params.length * 4)
    const dv = new DataView(buf)
    dv.setUint32(0, buf.byteLength, true)
    dv.setUint16(4, T_COMMAND, true)
    dv.setUint16(6, code, true)
    dv.setUint32(8, tid, true)
    params.forEach((p, i) => dv.setUint32(12 + i * 4, p >>> 0, true))
    const r = await this.device.transferOut(this.epOut, buf)
    if (r.status !== 'ok') {
      if (r.status === 'stall') await this.device.clearHalt('out', this.epOut)
      throw new PtpError(`falha ao enviar comando ${hex(code)} (${r.status})`)
    }
  }

  private parseResponse(c: Uint8Array): PtpResponse {
    const r = new Reader(c)
    const len = r.u32()
    const type = r.u16()
    const code = r.u16()
    r.u32() // transaction id
    if (type !== T_RESPONSE) throw new PtpError(`esperava resposta, veio tipo ${type}`)
    const params: number[] = []
    while (r.off + 4 <= Math.min(len, c.byteLength)) params.push(r.u32())
    if (c.byteLength > len && c.byteLength - len >= 12) this.pending = c.subarray(len)
    return { code, params }
  }

  protected async exchange(code: number, params: number[], tid: number, opts: TransactionOptions): Promise<PtpResponse> {
    await this.sendCommand(code, params, tid)
    let data: Uint8Array | undefined
    if (opts.dataIn) {
      const first = await this.read(CHUNK)
      const h = new Reader(first)
      const len = h.u32()
      const type = h.u16()
      if (type === T_RESPONSE) return this.parseResponse(first) // erro antes dos dados
      if (type !== T_DATA || len < 12) throw new PtpError(`fase de dados inválida (tipo ${type})`)
      const total = len - 12
      data = new Uint8Array(total)
      let got = Math.min(first.byteLength - 12, total)
      data.set(first.subarray(12, 12 + got))
      if (first.byteLength - 12 > total) this.pending = first.subarray(12 + total)
      while (got < total) {
        const c = await this.read(Math.min(CHUNK, this.roundUp(total - got)))
        const n = Math.min(c.byteLength, total - got)
        data.set(c.subarray(0, n), got)
        got += n
        if (c.byteLength > n) this.pending = c.subarray(n)
        opts.onProgress?.(got, total)
      }
    }
    const res = this.parseResponse(await this.read(this.roundUp(64)))
    return { ...res, data }
  }

  /** Escuta os eventos da câmera (endpoint de interrupção) até fechar. */
  async listenEvents(onEvent: (code: number, params: number[]) => void) {
    if (!this.epInt) return
    while (!this.closed) {
      try {
        const r = await this.device.transferIn(this.epInt, this.intPacket)
        if (r.status === 'stall') {
          await this.device.clearHalt('in', this.epInt)
          continue
        }
        if (!r.data || r.data.byteLength < 12) continue
        const rd = new Reader(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength))
        const len = rd.u32()
        const type = rd.u16()
        const code = rd.u16()
        rd.u32()
        if (type !== T_EVENT) continue
        const params: number[] = []
        while (rd.off + 4 <= Math.min(len, r.data.byteLength)) params.push(rd.u32())
        onEvent(code, params)
      } catch {
        if (this.closed) return
        await new Promise((res) => setTimeout(res, 500))
      }
    }
  }
}

export interface CapturedPhoto {
  name: string
  format: number
  data: Uint8Array
  width: number
  height: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Captura vinculada com câmera Sony em modo PC Remoto: avisa a cada foto tirada
 * na câmera e entrega o arquivo completo.
 */
export class SonyTether {
  ptp: PtpTransport
  info: DeviceInfo | null = null
  protocol = 0
  private wake: (() => void) | null = null
  private kicked = false
  private lastD215: number | null | undefined = undefined
  private stopped = false
  pollMs = 300

  constructor(ptp: PtpTransport) {
    this.ptp = ptp
  }

  get log() {
    return this.ptp.log
  }

  async connect(): Promise<DeviceInfo> {
    const p = this.ptp
    await p.open()
    const di = await p.call(OP.GetDeviceInfo, [], { dataIn: true })
    const info = parseDeviceInfo(di.data!)
    this.info = info
    this.log(`Câmera: ${info.manufacturer} ${info.model} (firmware ${info.version}), extensão ${hex(info.vendorExtension)}, ${info.operations.size} operações`)
    const sony = info.vendorExtension === SONY.vendorExtension || /sony/i.test(info.manufacturer)
    if (!sony) throw new PtpError(`Esta câmera (${info.manufacturer} ${info.model}) não é Sony. Por enquanto só câmeras Sony em PC Remoto.`)
    if (!info.operations.has(OP.SonySdioConnect)) {
      throw new PtpError('A câmera está conectada como armazenamento (MTP), não em PC Remoto. Veja o passo a passo acima.')
    }

    const open = await p.transaction(OP.OpenSession, [1])
    if (open.code !== RC.OK && open.code !== RC.SessionAlreadyOpen) throw new PtpError(`OpenSession respondeu ${hex(open.code)}`, open.code)

    await p.call(OP.SonySdioConnect, [1, 0, 0], { dataIn: true })
    await p.call(OP.SonySdioConnect, [2, 0, 0], { dataIn: true })
    for (let tries = 0; tries < 20; tries++) {
      const r = await p.call(OP.SonyGetExtDeviceInfo, [SONY.protocol300, 1], { dataIn: true })
      if (r.data && r.data.byteLength >= 2) {
        this.protocol = new DataView(r.data.buffer, r.data.byteOffset).getUint16(0, true)
        break
      }
      await sleep(100)
    }
    await p.call(OP.SonySdioConnect, [3, 0, 0], { dataIn: true })
    this.log(`Protocolo Sony ${hex(this.protocol, 3)} — conectado`)
    return info
  }

  /** Valor da 0xD215 (fotos esperando na memória), ou null se não achar a propriedade. */
  async objectInMemory(): Promise<number | null> {
    const r = await this.ptp.call(OP.SonyGetAllExtDevicePropInfo, [], { dataIn: true })
    let found: ReturnType<typeof findSonyProp> = null
    try {
      found = findSonyProp(r.data!, SONY.objectInMemory)
    } catch (err) {
      if (this.lastD215 === undefined) this.log(`Não consegui ler as propriedades (${(err as Error).message}); usando só os eventos.`)
    }
    const v = found && typeof found.value === 'number' ? found.value : null
    if (v !== this.lastD215) {
      this.log(v === null ? `0xD215 não encontrada (${r.data!.byteLength} bytes)` : `0xD215 = ${hex(v)}`)
      this.lastD215 = v
    }
    return v
  }

  private async fetchCaptured(onProgress?: (got: number, total: number) => void): Promise<CapturedPhoto | null> {
    let oiRes: PtpResponse | null = null
    for (let i = 0; i < 20; i++) {
      oiRes = await this.ptp.transaction(OP.GetObjectInfo, [SONY.capturedHandle], { dataIn: true })
      if (oiRes.code !== RC.DeviceBusy) break
      await sleep(100)
    }
    if (!oiRes || oiRes.code !== RC.OK || !oiRes.data) {
      this.log(`GetObjectInfo respondeu ${oiRes ? hex(oiRes.code) : '—'}`)
      return null
    }
    const oi = parseObjectInfo(oiRes.data)
    this.log(`Foto: ${oi.filename || '(sem nome)'} formato ${hex(oi.format)} ${oi.width}×${oi.height} ${(oi.size / 1e6).toFixed(1)} MB`)
    const r = await this.ptp.call(OP.GetObject, [SONY.capturedHandle], { dataIn: true, onProgress })
    const jpeg = oi.format === FORMAT_JPEG
    const name = oi.filename || `captura_${Date.now()}.${jpeg ? 'jpg' : 'arw'}`
    return { name, format: oi.format, data: r.data!, width: oi.width, height: oi.height }
  }

  /** Fica esperando fotos até `stop()`. Erros de conexão encerram o laço (câmera desligada/desconectada). */
  async watch(onPhoto: (p: CapturedPhoto) => void | Promise<void>, onProgress?: (got: number, total: number) => void) {
    void this.ptp.listenEvents((code, params) => {
      if (code === SONY.evObjectAdded || code === SONY.evPropChanged) {
        if (code === SONY.evObjectAdded) {
          this.log(`Evento: foto nova (${hex(params[0] ?? 0, 8)})`)
          this.kicked = true
        }
        this.wake?.()
      }
    })
    while (!this.stopped) {
      const v = await this.objectInMemory()
      if ((v !== null && v > 0x8000) || (v === null && this.kicked)) {
        this.kicked = false
        const photo = await this.fetchCaptured(onProgress)
        if (photo) await onPhoto(photo)
        continue // pode haver outra (RAW+JPEG)
      }
      this.kicked = false
      await new Promise<void>((res) => {
        const t = setTimeout(res, this.pollMs)
        this.wake = () => {
          clearTimeout(t)
          res()
        }
      })
      this.wake = null
    }
  }

  async stop() {
    this.stopped = true
    this.wake?.()
    try {
      if (!this.ptp.closed) await Promise.race([this.ptp.transaction(OP.CloseSession), sleep(1000)])
    } catch {
      /* desconectada */
    }
    await this.ptp.close()
  }
}
