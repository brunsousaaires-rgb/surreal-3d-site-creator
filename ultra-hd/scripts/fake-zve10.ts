// ZV-E10 simulada para testes (sem hardware), usada por test-ptp.ts e pelo teste no navegador.
// Comportamento USB realista: cada mensagem é uma transferência; se o tamanho for múltiplo
// do pacote (512) vem um pacote vazio (ZLP) depois; transferIn devolve no máximo o pedido.
// A lógica da câmera fica em handle(); o Wi-Fi (fake-zve10-wifi.ts) usa a mesma.
// Não importa nada do app de propósito: representa a câmera de forma independente.

const OP = {
  GetDeviceInfo: 0x1001,
  OpenSession: 0x1002,
  CloseSession: 0x1003,
  GetObjectInfo: 0x1008,
  GetObject: 0x1009,
  SonySdioConnect: 0x9201,
  SonyGetExtDeviceInfo: 0x9202,
  SonyGetAllExtDevicePropInfo: 0x9209,
}
const SONY = { objectInMemory: 0xd215, capturedHandle: 0xffffc001, evObjectAdded: 0xc201, protocol300: 0x12c }

function check(cond: boolean, msg: string) {
  if (!cond) throw new Error(`câmera simulada: ${msg}`)
}

export const PACKET = 512

export class Writer {
  bytes: number[] = []
  u8(v: number) {
    this.bytes.push(v & 0xff)
    return this
  }
  u16(v: number) {
    return this.u8(v).u8(v >> 8)
  }
  u32(v: number) {
    return this.u16(v & 0xffff).u16(v >>> 16)
  }
  str(s: string) {
    if (!s) return this.u8(0)
    this.u8(s.length + 1)
    for (const c of s) this.u16(c.charCodeAt(0))
    return this.u16(0)
  }
  arr16(a: number[]) {
    this.u32(a.length)
    for (const v of a) this.u16(v)
    return this
  }
  get data() {
    return new Uint8Array(this.bytes)
  }
}

export function container(type: number, code: number, tid: number, payload: Uint8Array | number[] = []) {
  const p = payload instanceof Uint8Array ? payload : new Writer().data
  const params = Array.isArray(payload) ? payload : []
  const len = 12 + (payload instanceof Uint8Array ? p.byteLength : params.length * 4)
  const out = new Uint8Array(len)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, len, true)
  dv.setUint16(4, type, true)
  dv.setUint16(6, code, true)
  dv.setUint32(8, tid, true)
  if (payload instanceof Uint8Array) out.set(p, 12)
  else params.forEach((v, i) => dv.setUint32(12 + i * 4, v, true))
  return out
}

/** Lista de propriedades no formato do 0x9209, com vários tipos e formas (inclui a 2ª lista das Sonys novas). */
export function propList(d215: number) {
  const w = new Writer().u32(7).u32(0)
  // 0x5004 UINT8, enumeração + segunda enumeração
  w.u16(0x5004).u16(0x0002).u8(1).u8(1).u8(2).u8(3).u8(2).u16(3).u8(2).u8(3).u8(0x13).u16(2).u8(2).u8(3)
  // 0xD20D string, sem forma
  w.u16(0xd20d).u16(0xffff).u8(0).u8(2).str('').str('ABC').u8(0)
  // 0x500E UINT16, faixa
  w.u16(0x500e).u16(0x0004).u8(1).u8(1).u16(1).u16(2).u8(1).u16(0).u16(10).u16(1)
  // 0xD21E INT8, sem forma
  w.u16(0xd21e).u16(0x0001).u8(0).u8(1).u8(0xff).u8(0xfe).u8(0)
  // 0xD222 UINT16, enumeração [1,17,16]
  w.u16(0xd222).u16(0x0004).u8(1).u8(1).u16(1).u16(17).u8(2).u16(3).u16(1).u16(17).u16(16)
  // 0xD2C1 array de UINT16
  w.u16(0xd2c1).u16(0x4004).u8(0).u8(1).u32(2).u16(1).u16(2).u32(3).u16(4).u16(5).u16(6).u8(0)
  // 0xD215 UINT16 (objeto na memória)
  w.u16(SONY.objectInMemory).u16(0x0004).u8(0).u8(1).u16(0).u16(d215).u8(0)
  // mais uma depois, para garantir que paramos no lugar certo
  w.u16(0xd2ff).u16(0x0006).u8(0).u8(1).u32(0).u32(42).u8(0)
  return w.data
}

export class FakeZvE10 {
  vendorId = 0x054c
  productId = 0x0d97
  opened = false
  configuration = {
    interfaces: [
      {
        interfaceNumber: 0,
        alternates: [
          {
            alternateSetting: 0,
            interfaceClass: 6,
            endpoints: [
              { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: PACKET },
              { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: PACKET },
              { endpointNumber: 3, direction: 'in', type: 'interrupt', packetSize: 64 },
            ],
          },
        ],
      },
    ],
  }
  bulk: Uint8Array[] = []
  events: Uint8Array[] = []
  waiters: (() => void)[] = []
  ram: { name: string; format: number; data: Uint8Array }[] = []
  sessionOpen = false
  sdioPhase = 0
  ops: number[] = []
  partialReads = 0
  zlps = 0
  /** Quem mais quer saber dos eventos (o lado Wi-Fi). */
  eventListeners: ((code: number, params: number[]) => void)[] = []

  async open() {
    this.opened = true
  }
  async close() {
    this.opened = false
  }
  async selectConfiguration() {}
  async claimInterface() {}
  async releaseInterface() {}
  async selectAlternateInterface() {}
  async clearHalt() {}

  private wake() {
    const w = this.waiters
    this.waiters = []
    for (const f of w) f()
  }
  private send(msg: Uint8Array) {
    this.bulk.push(msg)
    if (msg.byteLength % PACKET === 0) {
      this.bulk.push(new Uint8Array(0))
      this.zlps++
    }
    this.wake()
  }
  get d215() {
    return this.ram.length ? 0x8000 + this.ram.length : 0x8000
  }

  shoot(name: string, format: number, size: number | Uint8Array) {
    const data = typeof size === 'number' ? new Uint8Array(size) : size
    if (typeof size === 'number') for (let i = 0; i < size; i++) data[i] = (i * 31 + name.length) & 0xff
    this.ram.push({ name, format, data })
    this.events.push(container(4, SONY.evObjectAdded, 0, [SONY.capturedHandle]))
    for (const f of this.eventListeners) f(SONY.evObjectAdded, [SONY.capturedHandle])
    this.wake()
    return data
  }

  async transferOut(_ep: number, buf: ArrayBuffer) {
    const dv = new DataView(buf)
    const code = dv.getUint16(6, true)
    const tid = dv.getUint32(8, true)
    const params: number[] = []
    for (let o = 12; o + 4 <= buf.byteLength; o += 4) params.push(dv.getUint32(o, true))
    const r = this.handle(code, tid, params)
    if (r.data) this.send(container(2, code, tid, r.data))
    this.send(container(3, r.code, tid))
    return { status: 'ok' as const, bytesWritten: buf.byteLength }
  }

  /** Executa uma operação; devolve os dados (se houver) e o código de resposta. */
  handle(code: number, tid: number, params: number[]): { data?: Uint8Array; code: number } {
    this.ops.push(code)
    let out: Uint8Array | undefined
    const data = (p: Uint8Array) => (out = p)
    const reply = (rc = 0x2001) => ({ data: out, code: rc })
    switch (code) {
      case OP.GetDeviceInfo:
        data(
          new Writer()
            .u16(100)
            .u32(0x11)
            .u16(100)
            .str('Sony PTP Extensions')
            .u16(0)
            .arr16([0x1001, 0x1002, 0x1003, 0x1008, 0x1009, 0x9201, 0x9202, 0x9209])
            .arr16([0xc201, 0xc203])
            .arr16([0x5004])
            .arr16([])
            .arr16([0x3801, 0xb101])
            .str('Sony Corporation')
            .str('ZV-E10')
            .str('2.01')
            .str('0123456789')
            .data,
        )
        return reply()
      case OP.OpenSession:
        check(tid === 0, 'OpenSession precisa de transaction id 0')
        this.sessionOpen = true
        return reply()
      case OP.SonySdioConnect:
        check(this.sessionOpen, 'sessão aberta')
        check(params[0] === (this.sdioPhase === 0 ? 1 : this.sdioPhase === 1 ? 2 : 3), 'ordem do SDIO connect')
        this.sdioPhase = params[0]
        data(new Uint8Array(8))
        return reply()
      case OP.SonyGetExtDeviceInfo:
        check(this.sdioPhase === 2, 'GetExtDeviceInfo entre as fases 2 e 3')
        check(params[0] === SONY.protocol300, 'pede o protocolo 3.00')
        data(new Writer().u16(0x12c).arr16([0x5004, 0xd215, 0xd222]).arr16([0xd2c1]).data)
        return reply()
      case OP.SonyGetAllExtDevicePropInfo:
        check(this.sdioPhase === 3, 'lista de propriedades só depois da fase 3')
        data(propList(this.d215))
        return reply()
      case OP.GetObjectInfo: {
        check(params[0] === SONY.capturedHandle, 'handle da foto capturada')
        const o = this.ram[0]
        if (!o) return reply(0x2009)
        data(
          new Writer()
            .u32(0)
            .u16(o.format)
            .u16(0)
            .u32(o.data.byteLength)
            .u16(0x3801)
            .u32(0)
            .u32(160)
            .u32(120)
            .u32(6000)
            .u32(4000)
            .u32(24)
            .u32(0)
            .u16(0)
            .u32(0)
            .u32(0)
            .str(o.name)
            .str('20261202T101500')
            .str('')
            .str('').data,
        )
        return reply()
      }
      case OP.GetObject: {
        const o = this.ram.shift()!
        data(o.data)
        return reply()
      }
      case OP.CloseSession:
        this.sessionOpen = false
        return reply()
      default:
        return reply(0x2005)
    }
  }

  async transferIn(ep: number, length: number) {
    const queue = ep === 1 ? this.bulk : this.events
    while (!queue.length) await new Promise<void>((r) => this.waiters.push(r))
    const head = queue[0]
    let out: Uint8Array
    if (head.byteLength <= length) {
      queue.shift()
      out = head
    } else {
      if (length % PACKET !== 0) return { status: 'babble' as const, data: undefined }
      out = head.subarray(0, length)
      queue[0] = head.subarray(length)
      this.partialReads++
    }
    const copy = new Uint8Array(out)
    return { status: 'ok' as const, data: new DataView(copy.buffer) }
  }
}
