// Mensagens entre a tela (main.ts) e o processamento (worker.ts).

export type Quality = 'fast' | 'max'
export type Precision = 'fp16' | 'fp32'

export interface Settings {
  /** Tamanho final em relação à foto original. */
  outScale: 1 | 2
  /** "fast": a IA trabalha com a foto na metade da resolução (≈4× mais rápido). */
  quality: Quality
  /** 0 = preserva textura/ruído, 1 = limpa o ruído com força (pele mais lisa). */
  denoise: number
  /** 0..1: quanto do resultado da IA entra por cima da foto original. */
  intensity: number
  /** Qualidade do JPEG salvo (0..1). */
  jpegQuality: number
}

export const DEFAULT_SETTINGS: Settings = {
  outScale: 1,
  quality: 'fast',
  denoise: 0.5,
  intensity: 0.85,
  jpegQuality: 0.95,
}

/**
 * O modelo sempre aumenta 4×; depois o grafo faz média k×k.
 * k também define em que resolução a foto entra na IA: entrada = saída × k / 4.
 *   rápida + original → IA a 50%, k=2   máxima + original → IA a 100%, k=4
 *   rápida + 2×       → IA a 50%, k=1   máxima + 2×       → IA a 100%, k=2
 */
export function poolFactor(s: Pick<Settings, 'outScale' | 'quality'>): 1 | 2 | 4 {
  if (s.outScale === 1) return s.quality === 'fast' ? 2 : 4
  return s.quality === 'fast' ? 1 : 2
}

export type ToWorker =
  | { type: 'init'; denoise: number; precision?: Precision }
  | { type: 'process'; id: number; file: File; settings: Settings }
  | { type: 'cancel'; id: number }

export type FromWorker =
  | { type: 'status'; message: string }
  | { type: 'ready'; backend: 'webgpu' | 'wasm'; precision: Precision; note?: string }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'done'; id: number; blob: Blob; width: number; height: number; ms: number; capped: boolean }
  | { type: 'error'; id: number; message: string; cancelled?: boolean }
  | { type: 'fatal'; message: string }
