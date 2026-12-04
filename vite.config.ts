import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'content/home-summary.json', 'avatars/*.png'],
      manifest: {
        name: 'CPA PASS 必过',
        short_name: 'CPA PASS',
        description: 'CPA PASS 必过：面向中国注册会计师专业阶段的学习空间',
        lang: 'zh-CN',
        theme_color: '#7c3aed',
        background_color: '#faf9ff',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          {
            src: './favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: /\/content\/releases\/[a-f0-9]{64}\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cpa-question-runtime-v1',
              expiration: { maxEntries: 30 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /\/content\/manifest\.json$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'cpa-question-manifest-v1',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /^https:\/\/[^/]+\.supabase\.co\//,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    css: true,
    restoreMocks: true,
  },
})
