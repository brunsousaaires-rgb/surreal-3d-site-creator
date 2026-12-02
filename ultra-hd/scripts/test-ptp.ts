// Teste da captura vinculada contra uma ZV-E10 simulada (sem hardware).
// Rode com: npm test

import assert from 'node:assert/strict'
import { findSonyProp, PtpUsb, SONY, SonyTether, type CapturedPhoto } from '../src/ptp.ts'
import { FakeZvE10, propList } from './fake-zve10.ts'

// ---------- testes ----------

const found = findSonyProp(propList(0x8002), SONY.objectInMemory)
assert.deepEqual(found?.value, 0x8002, 'acha a 0xD215 depois de enum duplo, string, faixa, int8 e array')
assert.equal(findSonyProp(propList(0x8000), 0xd2ff)?.value, 42, 'continua lendo depois da 0xD215')

const cam = new FakeZvE10()
const logs: string[] = []
const tether = new SonyTether(new PtpUsb(cam as unknown as USBDevice, (m) => logs.push(m)))
tether.pollMs = 50
const info = await tether.connect()
assert.equal(info.model, 'ZV-E10')
assert.equal(tether.protocol, 0x12c)

const got: CapturedPhoto[] = []
const watching = tether.watch((p) => {
  got.push(p)
})

const until = async (cond: () => boolean, ms = 5000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('tempo esgotado')
    await new Promise((r) => setTimeout(r, 10))
  }
}

await new Promise((r) => setTimeout(r, 200))
// Foto 1: tamanho que não é múltiplo de 512; foto 2 (RAW+JPEG): múltiplo exato → ZLP.
const jpg1 = cam.shoot('DSC00001.JPG', 0x3801, 3 * 1024 * 1024 + 123)
await until(() => got.length === 1)
const raw2 = cam.shoot('DSC00002.ARW', 0xb101, 2 * 1024 * 1024 - 12) // + cabeçalho de 12 = múltiplo de 512
const jpg2 = cam.shoot('DSC00002.JPG', 0x3801, 4096)
await until(() => got.length === 3)
// Pequena, cabe no primeiro bloco.
const jpg3 = cam.shoot('DSC00003.JPG', 0x3801, 100)
await until(() => got.length === 4)

assert.equal(got[0].name, 'DSC00001.JPG')
assert.deepEqual(got[0].data, jpg1)
assert.equal(got[1].name, 'DSC00002.ARW')
assert.equal(got[1].format, 0xb101)
assert.deepEqual(got[1].data, raw2)
assert.deepEqual(got[2].data, jpg2)
assert.deepEqual(got[3].data, jpg3)
assert.equal(got[0].width, 6000)
assert.ok(cam.zlps > 0, 'testou pacote vazio (ZLP)')
assert.ok(cam.partialReads > 0, 'testou leituras parciais')

await tether.stop()
await watching
assert.equal(cam.sessionOpen, false, 'fecha a sessão ao parar')
assert.equal(cam.ram.length, 0)

console.log(logs.join('\n'))
console.log(`\nOK: ${got.length} arquivos recebidos íntegros; ${cam.ops.length} operações; ${cam.zlps} ZLPs; ${cam.partialReads} leituras parciais`)
