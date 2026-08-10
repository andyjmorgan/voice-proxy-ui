import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
} as any)
