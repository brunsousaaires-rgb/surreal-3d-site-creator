// Conversa com o app "Ponte" (pasta android/). O navegador não pode abrir conexões TCP com
// a câmera; a Ponte abre por ele e repassa os bytes por WebSocket em 127.0.0.1 (só neste
// celular). Toda a lógica da câmera continua aqui na página.
//
// Rotas (todas WebSocket; a primeira mensagem é texto JSON):
//   /info                      → {"app":"ultrahd-ponte","version":1,"versionName":"1.0", "networks":[...]}
//   /scan?port=15740&hint=a,b  → {"ok":true,"hosts":["192.168.122.1"]}  (procura câmeras na rede)
//   /tcp?host=IP&port=15740    → {"ok":true} e depois só bytes (binário), nos dois sentidos

import { PtpError } from './ptp.ts'
import { ByteQueue, PTPIP_PORT, type ByteStream } from './ptpip.ts'

export const PONTE_PORT = 15741

let base = `ws://127.0.0.1:${PONTE_PORT}`
let makeWs = (url: string) => new WebSocket(url)

/** Para testes: outra porta e, fora do navegador, um WebSocket que mande o cabeçalho Origin. */
export function setPonteBase(url: string, make?: (url: string) => WebSocket) {
  base = url
  if (make) makeWs = make
}

export interface PonteInfo {
  app: string
  version: number
  versionName: string
  networks?: { name: string; address: string; prefix: number }[]
}

function openWs(path: string): WebSocket {
  const ws = makeWs(base + path)
  ws.binaryType = 'arraybuffer'
  return ws
}

/** Abre a rota, espera a primeira mensagem de texto (JSON) e devolve o WebSocket ainda aberto. */
function handshake(path: string, timeoutMs: number): Promise<{ ws: WebSocket; msg: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket
    try {
      ws = openWs(path)
    } catch (err) {
      reject(new PtpError(`Não consegui abrir a conexão com a Ponte (${(err as Error).message}).`))
      return
    }
    let done = false
    const finish = (err: Error | null, msg?: Record<string, unknown>) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (err) {
        try {
          ws.close()
        } catch {
          /* já fechado */
        }
        reject(err)
      } else resolve({ ws, msg: msg! })
    }
    const timer = setTimeout(() => finish(new PtpError('A Ponte não respondeu a tempo.')), timeoutMs)
    ws.addEventListener('message', (e) => {
      if (done || typeof e.data !== 'string') return
      try {
        finish(null, JSON.parse(e.data) as Record<string, unknown>)
      } catch {
        finish(new PtpError('Resposta estranha da Ponte.'))
      }
    })
    ws.addEventListener('close', () => finish(new PtpError('A Ponte não está aberta neste celular.')))
  })
}

/** A Ponte está rodando? Devolve as informações dela, ou null. */
export async function ponteInfo(timeoutMs = 2500): Promise<PonteInfo | null> {
  try {
    const { ws, msg } = await handshake('/info', timeoutMs)
    ws.close()
    return msg.app === 'ultrahd-ponte' ? (msg as unknown as PonteInfo) : null
  } catch {
    return null
  }
}

/** Procura câmeras (porta PTP/IP aberta) nas redes do celular. `hints`: IPs para testar primeiro. */
export async function ponteScan(hints: string[], timeoutMs = 20000): Promise<string[]> {
  const q = new URLSearchParams({ port: String(PTPIP_PORT), hint: hints.filter(Boolean).join(',') })
  const { ws, msg } = await handshake(`/scan?${q}`, timeoutMs)
  ws.close()
  if (!msg.ok) throw new PtpError(String(msg.error || 'A Ponte não conseguiu procurar a câmera.'))
  return (msg.hosts as string[]) ?? []
}

/** Abre uma conexão TCP com a câmera, pela Ponte. */
export async function ponteTcp(host: string, port = PTPIP_PORT, timeoutMs = 12000): Promise<ByteStream> {
  const q = new URLSearchParams({ host, port: String(port) })
  const { ws, msg } = await handshake(`/tcp?${q}`, timeoutMs)
  if (!msg.ok) {
    ws.close()
    throw new PtpError(String(msg.error || `Não consegui conectar em ${host}.`))
  }
  const queue = new ByteQueue()
  ws.addEventListener('message', (e) => {
    if (e.data instanceof ArrayBuffer) queue.push(new Uint8Array(e.data))
  })
  ws.addEventListener('close', () => queue.fail(new PtpError('A conexão Wi-Fi com a câmera caiu.')))
  return {
    write: (d) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(d as Uint8Array<ArrayBuffer>)
    },
    read: (n, idleMs) => queue.read(n, idleMs),
    close: () => ws.close(),
  }
}
