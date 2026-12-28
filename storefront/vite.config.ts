import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // On AWS, CloudFront sends /api to the API. This does the same on your machine.
    proxy: { '/api': 'http://localhost:5080' },
    // Stop when port 5173 is taken. By default, Vite moves to another one, and VS Code would open the wrong page.
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      // Count every file. By default, only files that a test loads count, so one without any test does not show up.
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.*', 'src/test/**'],
      reporter: ['text'],
      // "npm test" fails below these, so new code needs tests. They say that a line ran, not that a test
      // would notice a mistake in it, so there is no reward for 100.
      thresholds: { lines: 95, branches: 90 },
    },
  },
})
