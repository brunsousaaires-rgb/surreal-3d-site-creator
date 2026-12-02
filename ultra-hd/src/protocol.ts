// Mensagens entre a tela (main.ts) e o processamento (worker.ts).

export type Quality = 'turbo' | 'fast' | 'max'
export type Precision = 'fp16' | 'fp32'
/** gpu = motor próprio em WebGPU; ort = onnxruntime na GPU; wasm = onnxruntime no processador */
export type Engine = 'gpu' | 'ort' | 'wasm'

export interface Settings {
  /** Tamanho final em relação à foto original. */
  outScale: 1 | 2
  /** Em que resolução a IA trabalha: turbo 25%, rápida 50%, máxima 100% (por lado). */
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
  quality: 'turbo',
  denoise: 0.5,
  intensity: 0.85,
  jpegQuality: 0.95,
}

/**
 * O modelo sempre aumenta 4×; depois faz média k×k.
 * k também define em que resolução a foto entra na IA: entrada = saída × k / 4.
 *   turbo + original → IA a 25%, k=1   rápida + original → 50%, k=2   máxima + original → 100%, k=4
 *   turbo/rápida + 2× → IA a 50% da foto, k=1                          máxima + 2×       → 100%, k=2
 */
export function poolFactor(s: Pick<Settings, 'outScale' | 'quality'>): 1 | 2 | 4 {
  if (s.outScale === 1) return s.quality === 'turbo' ? 1 : s.quality === 'fast' ? 2 : 4
  return s.quality === 'max' ? 2 : 1
}

/** O que foi medido no aparelho; a tela guarda e devolve no próximo início para não medir de novo. */
export interface EngineHint {
  v: number
  engine: 'gpu' | 'ort'
  precision: Precision
  shape?: string
  /** navegador em que foi medido: atualizou o Chrome → mede de novo */
  ua: string
}

export interface Stats {
  engine: Engine
  precision: Precision
  /** pedaços processados pela IA */
  tiles: number
  /** tempo só da IA (os pedaços), em ms */
  aiMs: number
  /** resolução em que a IA trabalhou */
  aiW: number
  aiH: number
}

export type ToWorker =
  | { type: 'init'; denoise: number; hint?: EngineHint }
  | { type: 'process'; id: number; file: File; settings: Settings }
  | { type: 'cancel'; id: number }

export type FromWorker =
  | { type: 'status'; message: string }
  | { type: 'ready'; engine: Engine; precision: Precision; hint?: EngineHint; note?: string }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'done'; id: number; blob: Blob; width: number; height: number; ms: number; capped: boolean; stats: Stats }
  | { type: 'error'; id: number; message: string; cancelled?: boolean }
  | { type: 'fatal'; message: string }
