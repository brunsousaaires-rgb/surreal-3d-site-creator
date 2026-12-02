// PTP/IP: o mesmo protocolo de câmera do cabo, só que por TCP (porta 15740), em duas
// conexões: uma de comandos e outra de eventos. É o que a Sony usa no "PC Remoto" por Wi-Fi.
// Formato dos pacotes conforme o libgphoto2 (camlibs/ptp2/ptpip.c):
//   cabeçalho: tamanho u32 (inclui o cabeçalho) + tipo u32, tudo little-endian.
//
// O navegador não abre TCP. Quem abre é o app "Ponte" (pasta android/), e a página
// conversa com ele por WebSocket em 127.0.0.1 (veja ponte.ts).

import { hex, PtpError, PtpTransport, Reader, type PtpResponse, type TransactionOptions } from './ptp.ts'

export const PTPIP_PORT = 15740

const P = {
  InitCommandRequest: 1,
  InitCommandAck: 2,
  InitEventRequest: 3,
  InitEventAck: 4,
  InitFail: 5,
  CmdRequest: 6,
  CmdResponse: 7,
  Event: 8,
  StartData: 9,
  Data: 10,
  EndData: 12,
  Ping: 13,
  Pong: 14,
} as const

/** Sem nenhum byte da câmera por este tempo no meio de uma operação, a conexão é dada como perdida. */
const IDLE_TIMEOUT = 20_000
const READ_PIECE = 256 * 1024

/** Um fluxo de bytes (uma conexão TCP), seja pela Ponte ou, nos testes, um socket direto. */
export interface ByteStream {
  write(data: Uint8Array): void
  /** Lê exatamente `n` bytes. Rejeita se a conexão fechar ou passar `idleMs` sem chegar nada. */
  read(n: number, idleMs?: number): Promise<Uint8Array>
  close(): void
}

interface Waiter {
  n: number
  idleMs: number
  resolve: (b: Uint8Array) => void
  reject: (e: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

/** Junta os pedaços que chegam pela rede e entrega leituras de tamanho exato. */
export class ByteQueue {
  private chunks: Uint8Array[] = []
  private size = 0
  private waiter: Waiter | null = null
  private error: Error | null = null

  push(chunk: Uint8Array) {
    if (!chunk.byteLength || this.error) return
    this.chunks.push(chunk)
    this.size += chunk.byteLength
    if (this.waiter) this.arm(this.waiter)
    this.serve()
  }

  /** A conexão acabou: quem estiver esperando (e quem vier depois) recebe este erro. */
  fail(err: Error) {
    if (this.error) return
    this.error = err
    this.serve()
  }

  read(n: number, idleMs = 0): Promise<Uint8Array> {
    if (this.waiter) return Promise.reject(new PtpError('duas leituras ao mesmo tempo na mesma conexão'))
    return new Promise((resolve, reject) => {
      this.waiter = { n, idleMs, resolve, reject }
      this.arm(this.waiter)
      this.serve()
    })
  }

  private arm(w: Waiter) {
    if (!w.idleMs) return
    clearTimeout(w.timer)
    w.timer = setTimeout(() => {
      if (this.waiter !== w) return
      this.waiter = null
      w.reject(new PtpError('A câmera parou de responder pelo Wi-Fi.'))
    }, w.idleMs)
  }

  private serve() {
    const w = this.waiter
    if (!w) return
    if (this.size < w.n) {
      if (!this.error) return
      this.waiter = null
      clearTimeout(w.timer)
      w.reject(this.error)
      return
    }
    this.waiter = null
    clearTimeout(w.timer)
    w.resolve(this.take(w.n))
  }

  private take(n: number): Uint8Array {
    this.size -= n
    const head = this.chunks[0]
    if (head && head.byteLength >= n) {
      if (head.byteLength === n) this.chunks.shift()
      else this.chunks[0] = head.subarray(n)
      return head.subarray(0, n)
    }
    const out = new Uint8Array(n)
    let o = 0
    while (o < n) {
      const c = this.chunks[0]
      const k = Math.min(c.byteLength, n - o)
      out.set(c.subarray(0, k), o)
      o += k
      if (k === c.byteLength) this.chunks.shift()
      else this.chunks[0] = c.subarray(k)
    }
    return out
  }
}

function packet(type: number, bodyLen: number, fill?: (dv: DataView, bytes: Uint8Array) => void): Uint8Array {
  const bytes = new Uint8Array(8 + bodyLen)
  const dv = new DataView(bytes.buffer)
  dv.setUint32(0, bytes.byteLength, true)
  dv.setUint32(4, type, true)
  fill?.(dv, bytes)
  return bytes
}

async function readPacket(s: ByteStream, idleMs = 0): Promise<{ type: number; body: Uint8Array }> {
  const h = await s.read(8, idleMs)
  const dv = new DataView(h.buffer, h.byteOffset, 8)
  const len = dv.getUint32(0, true)
  const type = dv.getUint32(4, true)
  if (len < 8 || len > 64 << 20) throw new PtpError(`pacote PTP/IP com tamanho inválido (${len})`)
  const body = len > 8 ? await s.read(len - 8, idleMs) : new Uint8Array(0)
  return { type, body }
}

function utf16z(b: Uint8Array): string {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let s = ''
  for (let o = 0; o + 2 <= b.byteLength; o += 2) {
    const c = dv.getUint16(o, true)
    if (!c) break
    s += String.fromCharCode(c)
  }
  return s
}

function initFailMessage(reason: number): string {
  if (reason === 1) {
    return (
      'A câmera recusou este celular. No modo Ponto de acesso é preciso parear uma vez: na câmera, ' +
      'MENU → Rede → Função PC Remoto → Pareamento, e confirme quando ela perguntar.'
    )
  }
  if (reason === 2) return 'A câmera já está conectada a outro app (Imaging Edge, Evoto, Creators’ App…). Feche esse app e tente de novo.'
  return `A câmera recusou a conexão Wi-Fi (motivo ${hex(reason, 8)}).`
}

export interface PtpIpOptions {
  /** Identidade deste celular para a câmera (16 bytes). Mantenha a mesma para não precisar parear de novo. */
  guid: Uint8Array
  /** Nome que aparece na câmera. */
  name: string
}

/** Uma câmera PTP pelo Wi-Fi (PTP/IP). `connect` abre cada uma das duas conexões TCP. */
export class PtpIp extends PtpTransport {
  private cmd: ByteStream | null = null
  private evt: ByteStream | null = null
  private connect: () => Promise<ByteStream>
  private opts: PtpIpOptions
  cameraName = ''

  constructor(connect: () => Promise<ByteStream>, opts: PtpIpOptions, log?: (msg: string) => void) {
    super(log)
    this.connect = connect
    this.opts = opts
  }

  async open() {
    const cmd = (this.cmd = await this.connect())
    const name = this.opts.name.slice(0, 40)
    cmd.write(
      packet(P.InitCommandRequest, 16 + (name.length + 1) * 2 + 4, (dv, bytes) => {
        bytes.set(this.opts.guid.subarray(0, 16), 8)
        for (let i = 0; i < name.length; i++) dv.setUint16(24 + i * 2, name.charCodeAt(i), true)
        const v = 24 + (name.length + 1) * 2
        dv.setUint16(v, 0x0000, true) // versão 1.0: menor, depois maior
        dv.setUint16(v + 2, 0x0001, true)
      }),
    )
    const ack = await readPacket(cmd, IDLE_TIMEOUT * 3) // a câmera pode estar esperando o OK do pareamento
    if (ack.type === P.InitFail) {
      const reason = ack.body.byteLength >= 4 ? new Reader(ack.body).u32() : 0
      throw new PtpError(initFailMessage(reason))
    }
    if (ack.type !== P.InitCommandAck || ack.body.byteLength < 20) throw new PtpError(`resposta inesperada ao iniciar PTP/IP (tipo ${ack.type})`)
    const connection = new Reader(ack.body).u32()
    this.cameraName = utf16z(ack.body.subarray(20))
    this.log(`PTP/IP: conectado a "${this.cameraName}" (conexão ${connection})`)

    // Algumas câmeras demoram um instante para aceitar a conexão de eventos.
    let lastErr: unknown
    for (let tries = 0; tries < 3 && !this.evt; tries++) {
      try {
        this.evt = await this.connect()
      } catch (err) {
        lastErr = err
        await new Promise((r) => setTimeout(r, 300))
      }
    }
    const evt = this.evt
    if (!evt) throw lastErr
    evt.write(packet(P.InitEventRequest, 4, (dv) => dv.setUint32(8, connection, true)))
    const eack = await readPacket(evt, IDLE_TIMEOUT)
    if (eack.type === P.InitFail) throw new PtpError(initFailMessage(eack.body.byteLength >= 4 ? new Reader(eack.body).u32() : 0))
    if (eack.type !== P.InitEventAck) throw new PtpError(`resposta inesperada ao abrir os eventos (tipo ${eack.type})`)
  }

  async close() {
    this.closed = true
    this.cmd?.close()
    this.evt?.close()
  }

  protected async exchange(code: number, params: number[], tid: number, opts: TransactionOptions): Promise<PtpResponse> {
    const cmd = this.cmd
    if (!cmd) throw new PtpError('conexão não aberta')
    cmd.write(
      packet(P.CmdRequest, 10 + params.length * 4, (dv) => {
        dv.setUint32(8, 1, true) // fase de dados: 1 = nenhuma ou câmera→celular
        dv.setUint16(12, code, true)
        dv.setUint32(14, tid, true)
        params.forEach((p, i) => dv.setUint32(18 + i * 4, p >>> 0, true))
      }),
    )
    let parts: Uint8Array[] | null = null
    let got = 0
    let total = 0
    for (;;) {
      const h = await cmd.read(8, IDLE_TIMEOUT)
      const hv = new DataView(h.buffer, h.byteOffset, 8)
      const len = hv.getUint32(0, true)
      const type = hv.getUint32(4, true)
      if (len < 8) throw new PtpError(`pacote PTP/IP com tamanho inválido (${len})`)
      if (type === P.Data || type === P.EndData) {
        // Dados de foto podem vir num pacote só, de vários MB: lê em pedaços para mostrar o progresso.
        if (!parts || len < 12) throw new PtpError('a câmera mandou dados sem anunciar')
        await cmd.read(4, IDLE_TIMEOUT) // transaction id
        let left = len - 12
        while (left > 0) {
          const piece = await cmd.read(Math.min(left, READ_PIECE), IDLE_TIMEOUT)
          parts.push(piece)
          got += piece.byteLength
          left -= piece.byteLength
          if (total) opts.onProgress?.(Math.min(got, total), total)
        }
        continue
      }
      if (len - 8 > 1 << 20) throw new PtpError(`pacote PTP/IP grande demais (tipo ${type})`)
      const body = len > 8 ? await cmd.read(len - 8, IDLE_TIMEOUT) : new Uint8Array(0)
      const r = new Reader(body)
      switch (type) {
        case P.StartData: {
          r.u32() // transaction id
          const lo = r.u32()
          const hi = r.left >= 4 ? r.u32() : 0
          total = hi === 0xffffffff && lo === 0xffffffff ? 0 : hi * 2 ** 32 + lo // tudo 1 = tamanho desconhecido
          if (total > 1 << 30) throw new PtpError(`a câmera anunciou ${total} bytes`)
          parts = []
          got = 0
          break
        }
        case P.CmdResponse: {
          const rc = r.u16()
          r.u32() // transaction id
          const out: number[] = []
          while (r.left >= 4) out.push(r.u32())
          let data: Uint8Array | undefined
          if (parts) {
            if (total && got !== total) throw new PtpError(`dados incompletos (${got} de ${total} bytes)`)
            data = parts.length === 1 ? parts[0] : new Uint8Array(got)
            if (parts.length !== 1) {
              let o = 0
              for (const p of parts) {
                data.set(p, o)
                o += p.byteLength
              }
            }
          }
          return { code: rc, params: out, data }
        }
        case P.Ping:
          cmd.write(packet(P.Pong, 0))
          break
        case P.Event:
          break // eventos vêm pela outra conexão; ignora se aparecer aqui
        default:
          throw new PtpError(`pacote PTP/IP inesperado (tipo ${type}) na operação ${hex(code)}`)
      }
    }
  }

  async listenEvents(onEvent: (code: number, params: number[]) => void) {
    const evt = this.evt
    if (!evt) return
    while (!this.closed) {
      let pkt: { type: number; body: Uint8Array }
      try {
        pkt = await readPacket(evt)
      } catch {
        return // conexão fechada; quem percebe e reconecta é o laço de comandos
      }
      if (pkt.type === P.Event && pkt.body.byteLength >= 6) {
        const r = new Reader(pkt.body)
        const code = r.u16()
        r.u32() // transaction id
        const params: number[] = []
        while (r.left >= 4) params.push(r.u32())
        onEvent(code, params)
      } else if (pkt.type === P.Ping) {
        evt.write(packet(P.Pong, 0))
      }
    }
  }
}

/** Gera uma identidade nova (16 bytes aleatórios) para este celular. */
export function newGuid(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(16))
}
