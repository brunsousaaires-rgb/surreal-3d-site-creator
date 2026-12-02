// ZV-E10 simulada no Wi-Fi: servidor PTP/IP (TCP) com a mesma lógica de câmera de fake-zve10.ts.
// Realista no que importa para o app: duas conexões (comandos e eventos), dados grandes em
// vários pacotes, escrita picada (como o TCP entrega), ping na conexão de eventos e,
// opcionalmente, recusa de quem não foi pareado (modo Ponto de acesso).
// Também roda sozinha para testes manuais: node scripts/fake-zve10-wifi.ts [porta]

import net from 'node:net'
import { FakeZvE10 } from './fake-zve10.ts'

const T = { InitCmdReq: 1, InitCmdAck: 2, InitEvtReq: 3, InitEvtAck: 4, InitFail: 5, CmdReq: 6, CmdResp: 7, Event: 8, Start: 9, Data: 10, End: 12, Ping: 13, Pong: 14 }

function pkt(type: number, body: Uint8Array | number[] = []) {
  const b = body instanceof Uint8Array ? body : new Uint8Array(body)
  const out = new Uint8Array(8 + b.byteLength)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, out.byteLength, true)
  dv.setUint32(4, type, true)
  out.set(b, 8)
  return out
}

function le(...fields: [number, 2 | 4][]) {
  const out = new Uint8Array(fields.reduce((n, [, w]) => n + w, 0))
  const dv = new DataView(out.buffer)
  let o = 0
  for (const [v, w] of fields) {
    if (w === 2) dv.setUint16(o, v, true)
    else dv.setUint32(o, v >>> 0, true)
    o += w
  }
  return out
}

/** Lê pacotes PTP/IP de um socket, juntando os pedaços. */
function onPackets(sock: net.Socket, cb: (type: number, body: Buffer) => void) {
  let buf = Buffer.alloc(0)
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d])
    while (buf.length >= 8) {
      const len = buf.readUInt32LE(0)
      if (buf.length < len) break
      cb(buf.readUInt32LE(4), buf.subarray(8, len))
      buf = buf.subarray(len)
    }
  })
}

export class FakeZvE10Wifi {
  cam = new FakeZvE10()
  server = net.createServer((s) => this.accept(s))
  port = 0
  guid = Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i)
  /** Modo Ponto de acesso: só aceita celulares pareados. */
  requirePairing = false
  paired = new Set<string>()
  /** Quem tentou conectar sem estar pareado (para o teste "parear" depois). */
  lastRejected = ''
  names: string[] = []
  pongs = 0
  pingEveryMs = 0
  conns = 0
  private evt: net.Socket | null = null
  private cmd: net.Socket | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null

  constructor() {
    this.cam.eventListeners.push((code, params) => {
      this.evt?.write(pkt(T.Event, le([code, 2], [0, 4], ...params.map((p) => [p, 4] as [number, 4]))))
    })
  }

  listen(port = 0, host = '127.0.0.1') {
    return new Promise<number>((res) => {
      this.server.listen(port, host, () => {
        this.port = (this.server.address() as net.AddressInfo).port
        res(this.port)
      })
    })
  }

  /** Simula a câmera desligando: derruba as conexões. */
  dropConnections() {
    this.cmd?.destroy()
    this.evt?.destroy()
  }

  close() {
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.dropConnections()
    return new Promise<void>((res) => this.server.close(() => res()))
  }

  /** Escreve picado, como o TCP entrega na vida real. */
  private write(s: net.Socket, data: Uint8Array) {
    let o = 0
    let i = 0
    while (o < data.byteLength) {
      const n = Math.min(data.byteLength - o, [7, 1500, 3, 65536, 900][i++ % 5])
      s.write(data.subarray(o, o + n))
      o += n
    }
  }

  private accept(s: net.Socket) {
    let role: 'cmd' | 'evt' | null = null
    s.on('error', () => {})
    s.on('close', () => {
      if (role === 'cmd' && this.cmd === s) {
        this.cmd = null
        this.cam.sessionOpen = false
        this.cam.sdioPhase = 0
        this.evt?.destroy()
      }
      if (role === 'evt' && this.evt === s) {
        this.evt = null
        if (this.pingTimer) clearInterval(this.pingTimer)
      }
    })
    onPackets(s, (type, body) => {
      if (!role) {
        if (type === T.InitCmdReq) {
          const guid = Buffer.from(body.subarray(0, 16)).toString('hex')
          let name = ''
          for (let o = 16; o + 2 <= body.length; o += 2) {
            const c = body.readUInt16LE(o)
            if (!c) break
            name += String.fromCharCode(c)
          }
          this.names.push(name)
          if (this.requirePairing && !this.paired.has(guid)) {
            this.lastRejected = guid
            s.end(pkt(T.InitFail, le([1, 4])))
            return
          }
          if (this.cmd) {
            s.end(pkt(T.InitFail, le([2, 4])))
            return
          }
          role = 'cmd'
          this.cmd = s
          this.conns++
          const nameBytes = Buffer.from('ZV-E10\0', 'utf16le')
          this.write(s, pkt(T.InitCmdAck, Buffer.concat([Buffer.from(le([this.conns, 4])), Buffer.from(this.guid), nameBytes])))
        } else if (type === T.InitEvtReq) {
          if (!this.cmd || body.readUInt32LE(0) !== this.conns) {
            s.end(pkt(T.InitFail, le([3, 4])))
            return
          }
          role = 'evt'
          this.evt = s
          s.write(pkt(T.InitEvtAck))
          if (this.pingEveryMs) this.pingTimer = setInterval(() => this.evt?.write(pkt(T.Ping)), this.pingEveryMs)
        } else s.destroy()
        return
      }
      if (role === 'evt') {
        if (type === T.Pong) this.pongs++
        return
      }
      if (type !== T.CmdReq) return
      const code = body.readUInt16LE(4)
      const tid = body.readUInt32LE(6)
      const params: number[] = []
      for (let o = 10; o + 4 <= body.length; o += 4) params.push(body.readUInt32LE(o))
      let r: { data?: Uint8Array; code: number }
      try {
        r = this.cam.handle(code, tid, params)
      } catch (err) {
        console.error(String(err))
        s.destroy()
        return
      }
      if (r.data) {
        const d = r.data
        this.write(s, pkt(T.Start, le([tid, 4], [d.byteLength, 4], [0, 4])))
        // Pequeno: tudo no EndData. Grande: vários Data de 64 KiB e o resto no EndData.
        const piece = d.byteLength > 200_000 ? 65536 : d.byteLength
        let o = 0
        while (d.byteLength - o > piece) {
          this.write(s, pkt(T.Data, Buffer.concat([Buffer.from(le([tid, 4])), d.subarray(o, o + piece)])))
          o += piece
        }
        this.write(s, pkt(T.End, Buffer.concat([Buffer.from(le([tid, 4])), d.subarray(o)])))
      }
      this.write(s, pkt(T.CmdResp, le([r.code, 2], [tid, 4])))
    })
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cam = new FakeZvE10Wifi()
  cam.pingEveryMs = 5000
  const port = await cam.listen(Number(process.argv[2] ?? 15740), process.argv[3] ?? '127.0.0.1')
  console.log(`ZV-E10 simulada (Wi-Fi) em ${process.argv[3] ?? '127.0.0.1'}:${port}. Digite "f" + Enter para tirar uma foto.`)
  let n = 1
  process.stdin.on('data', (d) => {
    if (String(d).trim() === 'f') cam.cam.shoot(`DSC${String(n++).padStart(5, '0')}.JPG`, 0x3801, 2_000_000)
  })
}
