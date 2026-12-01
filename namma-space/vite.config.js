import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    outDir: 'dist/client',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 650,
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } } },
  },
})
