// float32 → float16 (bits), com arredondamento para o mais próximo.
const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)

export function toHalf(v: number): number {
  f32[0] = v
  const x = u32[0]
  const sign = (x >>> 16) & 0x8000
  const exp = (x >>> 23) & 0xff
  let mant = x & 0x7fffff
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0)
  const e = exp - 127 + 15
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

export function toHalfArray(src: Float32Array): Uint16Array {
  const h = new Uint16Array(src.length)
  for (let i = 0; i < src.length; i++) h[i] = toHalf(src[i])
  return h
}
