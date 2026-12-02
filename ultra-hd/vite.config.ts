import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // BASE_PATH=/repo/ultra-hd/ para publicar num subcaminho (ex.: GitHub Pages).
  base: process.env.BASE_PATH ?? '/',
  define: {
    __APP_BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')),
  },
  worker: { format: 'es' },
  // O onnxruntime-web carrega o próprio .wasm; o pré-empacotamento do Vite atrapalha.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  server: { host: true },
  preview: { host: true },
})
