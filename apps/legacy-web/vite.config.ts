import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  root: import.meta.dirname,
  plugins: [tailwindcss()],
  build: {
    outDir: '../../dist/legacy-web',
    emptyOutDir: true,
    target: 'es2022',
  },
})
