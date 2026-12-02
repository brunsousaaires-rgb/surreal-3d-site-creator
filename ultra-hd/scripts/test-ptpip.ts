// Teste da captura pelo Wi-Fi (PTP/IP) contra uma ZV-E10 simulada, com sockets TCP diretos.
// O caminho pela Ponte (WebSocket) é testado em test-ponte.ts.
// Rode com: npm test

import assert from 'node:assert/strict'
import net from 'node:net'
import { SonyTether, type CapturedPhoto } from '../src/ptp.ts'
import { ByteQueue, PtpIp, type ByteStream } from '../src/ptpip.ts'
import { FakeZvE10Wifi } from './fake-zve10-wifi.ts'

function tcp(port: number): Promise<ByteStream> {
  return new Promise((resolve, reject) => {
    const q = new ByteQueue()
    const s = net.connect(port, '127.0.0.1', () =>
      resolve({
        write: (d) => void s.write(d),
        read: (n, idle) => q.read(n, idle),
        close: () => s.destroy(),
      }),
    )
    s.on('data', (d) => q.push(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)))
    s.on('close', () => q.fail(new Error('fechou')))
    s.on('error', reject)
  })
}

const until = async (cond: () => boolean, ms = 5000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('tempo esgotado')
    await new Promise((r) => setTimeout(r, 10))
  }
}

// ByteQueue: leituras exatas atravessando pedaços, e erro quando a conexão fecha.
{
  const q = new ByteQueue()
  q.push(new Uint8Array([1, 2, 3]))
  q.push(new Uint8Array([4]))
  q.push(new Uint8Array([5, 6, 7, 8, 9]))
  assert.deepEqual([...(await q.read(2))], [1, 2])
  assert.deepEqual([...(await q.read(5))], [3, 4, 5, 6, 7])
  const pending = q.read(4)
  q.fail(new Error('caiu'))
  await assert.rejects(pending, /caiu/)
  const idle = new ByteQueue()
  await assert.rejects(idle.read(1, 50), /parou de responder/)
}

const cam = new FakeZvE10Wifi()
cam.pingEveryMs = 40
const port = await cam.listen()
const guid = Uint8Array.from({ length: 16 }, (_, i) => i + 1)
const logs: string[] = []

// 1. Modo Ponto de acesso sem pareamento: a câmera recusa com mensagem clara.
cam.requirePairing = true
{
  const t = new SonyTether(new PtpIp(() => tcp(port), { guid, name: 'Ultra HD' }, (m) => logs.push(m)))
  await assert.rejects(t.connect(), /Pareamento/)
  await t.stop()
  assert.equal(cam.lastRejected, Buffer.from(guid).toString('hex'))
  cam.paired.add(cam.lastRejected) // o usuário pareou na câmera
}

// 2. Conecta, recebe fotos (grande em vários pacotes, RAW+JPEG, pequena), responde aos pings.
const tether = new SonyTether(new PtpIp(() => tcp(port), { guid, name: 'Ultra HD' }, (m) => logs.push(m)))
tether.pollMs = 50
const info = await tether.connect()
assert.equal(info.model, 'ZV-E10')
assert.equal(tether.protocol, 0x12c)
assert.equal(cam.names.at(-1), 'Ultra HD')

const got: CapturedPhoto[] = []
const progress: number[] = []
const watching = tether.watch(
  (p) => {
    got.push(p)
  },
  (g, t) => progress.push(g / t),
)
await new Promise((r) => setTimeout(r, 200))
const big = cam.cam.shoot('DSC00001.JPG', 0x3801, 3 * 1024 * 1024 + 123)
await until(() => got.length === 1)
const raw = cam.cam.shoot('DSC00002.ARW', 0xb101, 1_000_000)
const jpg = cam.cam.shoot('DSC00002.JPG', 0x3801, 4096)
await until(() => got.length === 3)
const tiny = cam.cam.shoot('DSC00003.JPG', 0x3801, 100)
await until(() => got.length === 4)

assert.equal(got[0].name, 'DSC00001.JPG')
assert.deepEqual(got[0].data, big)
assert.equal(got[1].format, 0xb101)
assert.deepEqual(got[1].data, raw)
assert.deepEqual(got[2].data, jpg)
assert.deepEqual(got[3].data, tiny)
assert.ok(progress.some((p) => p > 0 && p < 1), 'mostra o progresso no meio da foto grande')
await until(() => cam.pongs > 0)

// 3. Câmera desliga no meio: o laço termina com erro (o app então tenta reconectar).
cam.dropConnections()
await assert.rejects(watching)
await tether.stop()

// 4. Reconecta (mesma identidade, já pareada) e continua recebendo.
const again = new SonyTether(new PtpIp(() => tcp(port), { guid, name: 'Ultra HD' }, (m) => logs.push(m)))
again.pollMs = 50
await again.connect()
const got2: CapturedPhoto[] = []
const watching2 = again.watch((p) => {
  got2.push(p)
})
const after = cam.cam.shoot('DSC00004.JPG', 0x3801, 500_000)
await until(() => got2.length === 1)
assert.deepEqual(got2[0].data, after)
await again.stop()
await watching2
assert.equal(cam.cam.sessionOpen, false, 'fecha a sessão ao parar')

await cam.close()
console.log(logs.filter((l) => /PTP\/IP|Protocolo|Foto/.test(l)).join('\n'))
console.log(`\nOK (Wi-Fi): ${got.length + got2.length} arquivos íntegros; recusa sem pareamento; ${cam.pongs} pongs; reconexão depois de queda`)
