// Teste do caminho completo pelo Wi-Fi: página (ponte.ts + PTP/IP) → Ponte (o mesmo código Java
// do app Android, rodando na JVM) → ZV-E10 simulada em 127.0.0.2:15740.
// Precisa de Java (javac 11+). Rode com: npm run test:ponte

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SonyTether, type CapturedPhoto } from '../src/ptp.ts'
import { ponteInfo, ponteScan, ponteTcp, setPonteBase } from '../src/ponte.ts'
import { PtpIp } from '../src/ptpip.ts'
import { FakeZvE10Wifi } from './fake-zve10-wifi.ts'

const ORIGIN = 'https://teste.example'
const root = new URL('../android/', import.meta.url).pathname

function javaFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? javaFiles(p) : p.endsWith('.java') ? [p] : []
  })
}

const out = mkdtempSync(join(tmpdir(), 'ponte-'))
execFileSync('javac', ['-Xlint:-options', '-source', '8', '-target', '8', '-d', out, ...javaFiles(join(root, 'src/io/github/ultrahd/ponte/core')), ...javaFiles(join(root, 'jvm'))], {
  stdio: ['ignore', 'ignore', 'inherit'],
})
const ponte = spawn('java', ['-cp', out, 'io.github.ultrahd.ponte.jvm.PonteMain', '--port', '0', '--origin', ORIGIN], { stdio: ['ignore', 'pipe', 'inherit'] })
const status: string[] = []
const port = await new Promise<number>((resolve, reject) => {
  let buf = ''
  ponte.stdout.on('data', (d) => {
    buf += d
    for (const line of buf.split('\n')) {
      const m = /PONTE_PORT=(\d+)/.exec(line)
      if (m) resolve(Number(m[1]))
      if (line.startsWith('[ponte] ')) status.push(line.slice(8))
    }
    buf = buf.slice(buf.lastIndexOf('\n') + 1)
  })
  ponte.on('exit', (c) => reject(new Error(`a ponte saiu (${c})`)))
})

try {
  // Fora do navegador o WebSocket não manda Origin sozinho; o Chrome manda.
  type WsInit = { headers: Record<string, string> }
  const Ws = WebSocket as unknown as new (url: string, init: WsInit) => WebSocket
  setPonteBase(`ws://127.0.0.1:${port}`, (url) => new Ws(url, { headers: { origin: ORIGIN } }))

  const info = await ponteInfo()
  assert.equal(info?.app, 'ultrahd-ponte')

  // Página de outra origem: recusada.
  setPonteBase(`ws://127.0.0.1:${port}`, (url) => new Ws(url, { headers: { origin: 'https://mal.example' } }))
  assert.equal(await ponteInfo(), null, 'recusa outra origem')
  setPonteBase(`ws://127.0.0.1:${port}`, (url) => new Ws(url, { headers: { origin: ORIGIN } }))

  // Só rede local e só a porta PTP/IP.
  await assert.rejects(ponteTcp('8.8.8.8'), /rede local/)
  await assert.rejects(ponteTcp('127.0.0.2', 22), /rede local/)
  await assert.rejects(ponteTcp('camera.example.com'), /rede local/)

  const cam = new FakeZvE10Wifi()
  cam.pingEveryMs = 100
  await cam.listen(15740, '127.0.0.2')

  // Procura: acha pelo palpite; sem palpite não trava (as redes deste computador não são locais).
  assert.deepEqual(await ponteScan(['10.255.255.1', '127.0.0.2']), ['127.0.0.2'])
  const t0 = Date.now()
  await ponteScan([])
  assert.ok(Date.now() - t0 < 15000)

  const logs: string[] = []
  const guid = Uint8Array.from({ length: 16 }, (_, i) => 0x40 + i)
  const tether = new SonyTether(new PtpIp(() => ponteTcp('127.0.0.2'), { guid, name: 'Ultra HD' }, (m) => logs.push(m)))
  tether.pollMs = 50
  const camInfo = await tether.connect()
  assert.equal(camInfo.model, 'ZV-E10')
  const got: CapturedPhoto[] = []
  const watching = tether.watch((p) => {
    got.push(p)
  })
  await new Promise((r) => setTimeout(r, 200))
  const t1 = Date.now()
  const big = cam.cam.shoot('DSC00001.JPG', 0x3801, 12 * 1024 * 1024 + 7)
  const small = cam.cam.shoot('DSC00002.JPG', 0x3801, 1000)
  while (got.length < 2) {
    if (Date.now() - t1 > 20000) throw new Error('tempo esgotado esperando as fotos')
    await new Promise((r) => setTimeout(r, 20))
  }
  const ms = Date.now() - t1
  assert.deepEqual(got[0].data, big)
  assert.deepEqual(got[1].data, small)
  assert.ok(cam.pongs > 0, 'pongs passam pela ponte')

  // Câmera desliga: o laço termina e a ponte fecha o túnel.
  cam.dropConnections()
  await assert.rejects(watching)
  await tether.stop()
  await cam.close()
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(status.some((s) => /Câmera conectada/.test(s)))
  assert.equal(status.at(-1), 'Câmera desconectada')

  console.log(logs.filter((l) => /PTP\/IP|Protocolo/.test(l)).join('\n'))
  console.log(`\nOK (Ponte): origem e endereço checados; procura; 12 MB em ${ms} ms pela ponte; ${cam.pongs} pongs; queda tratada`)
} finally {
  ponte.kill()
}
