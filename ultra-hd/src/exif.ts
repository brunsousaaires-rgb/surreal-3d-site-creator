// Copia os metadados EXIF (data, câmera, lente, GPS…) da foto original para o
// JPEG gerado pelo canvas, que sai sem nenhum. Assim a galeria continua
// ordenando pela data em que a foto foi tirada.
//
// A orientação já foi aplicada nos pixels (createImageBitmap "from-image"),
// então a tag Orientation vira 1 e as dimensões são atualizadas.

const SOI = 0xd8
const SOS = 0xda
const APP0 = 0xe0
const APP1 = 0xe1

interface Segment {
  marker: number
  start: number
  end: number
}

function segments(b: Uint8Array): Segment[] {
  const out: Segment[] = []
  if (b[0] !== 0xff || b[1] !== SOI) return out
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) break
    const marker = b[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === SOS) break
    const len = (b[i + 2] << 8) | b[i + 3]
    if (len < 2 || i + 2 + len > b.length) break
    out.push({ marker, start: i, end: i + 2 + len })
    i += 2 + len
  }
  return out
}

function isExif(b: Uint8Array, s: Segment): boolean {
  const p = s.start + 4
  return s.marker === APP1 && s.end - p > 14 && String.fromCharCode(...b.subarray(p, p + 6)) === 'Exif\0\0'
}

/** Ajusta Orientation e PixelX/YDimension dentro do bloco TIFF (in place). */
function patchTiff(t: DataView, width: number, height: number): void {
  const le = t.getUint16(0) === 0x4949
  const u16 = (o: number) => t.getUint16(o, le)
  const u32 = (o: number) => t.getUint32(o, le)
  if (u16(2) !== 42) return

  const walk = (ifd: number, visit: (tag: number, type: number, entry: number) => void) => {
    if (ifd <= 0 || ifd + 2 > t.byteLength) return
    const n = u16(ifd)
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12
      if (e + 12 > t.byteLength) return
      visit(u16(e), u16(e + 2), e)
    }
  }
  const setNumber = (type: number, entry: number, value: number) => {
    if (type === 3 && value <= 0xffff) t.setUint16(entry + 8, value, le)
    else if (type === 4) t.setUint32(entry + 8, value, le)
  }

  let exifIfd = 0
  walk(u32(4), (tag, type, e) => {
    if (tag === 0x0112 && type === 3) t.setUint16(e + 8, 1, le)
    if (tag === 0x8769) exifIfd = u32(e + 8)
  })
  walk(exifIfd, (tag, type, e) => {
    if (tag === 0xa002) setNumber(type, e, width)
    if (tag === 0xa003) setNumber(type, e, height)
  })
}

/**
 * Devolve `output` com o EXIF de `source` (ou `output` intacto se a original não tiver EXIF).
 * `source` precisa conter só o começo do arquivo original (o EXIF fica nos primeiros 64 KB).
 */
export async function copyExif(source: ArrayBuffer, output: Blob, width: number, height: number): Promise<Blob> {
  try {
    const src = new Uint8Array(source)
    const seg = segments(src).find((s) => isExif(src, s))
    if (!seg) return output
    const exif = src.slice(seg.start, seg.end)
    const tiffStart = 4 + 6
    patchTiff(new DataView(exif.buffer, tiffStart, exif.length - tiffStart), width, height)

    const out = new Uint8Array(await output.arrayBuffer())
    const outSegs = segments(out)
    if (out[0] !== 0xff || out[1] !== SOI) return output
    // Exif vai logo depois do SOI; o APP0 (JFIF) do canvas sai, como em fotos de câmera.
    const parts: BlobPart[] = [out.subarray(0, 2), exif]
    let cursor = 2
    for (const s of outSegs) {
      if (s.marker === APP0 || isExif(out, s)) {
        parts.push(out.subarray(cursor, s.start))
        cursor = s.end
      }
    }
    parts.push(out.subarray(cursor))
    return new Blob(parts, { type: 'image/jpeg' })
  } catch {
    return output
  }
}
