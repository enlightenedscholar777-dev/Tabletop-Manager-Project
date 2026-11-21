import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        home: fileURLToPath(new URL('./index.html', import.meta.url)),
        quickCombat: fileURLToPath(new URL('./quickCombat.html', import.meta.url)),
        characterSheet: fileURLToPath(new URL('./charSheet.html', import.meta.url)),
        campaign: fileURLToPath(new URL('./campaign.html', import.meta.url)),
      },
    },
  },
})
