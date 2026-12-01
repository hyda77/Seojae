import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { fileURLToPath } from 'node:url';

// SINGLE=1 이면 HTML 파일 하나(모든 코드·스타일·작업자 포함)로 빌드한다. 서버 없이 파일로 열 수 있다.
const single = process.env.SINGLE === '1';

export default defineConfig({
  base: './',
  build: single
    ? { target: 'es2022', outDir: 'dist-single', assetsInlineLimit: 1e9, cssCodeSplit: false, chunkSizeWarningLimit: 1e9, rollupOptions: { output: { inlineDynamicImports: true } } }
    : { target: 'es2022', chunkSizeWarningLimit: 2500 },
  worker: { format: 'es' },
  resolve: single ? { alias: { 'virtual:pwa-register': fileURLToPath(new URL('./src/pwa-stub.js', import.meta.url)) } } : {},
  plugins: single ? [viteSingleFile()] : [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,mjs,woff2}'], maximumFileSizeToCacheInBytes: 6 * 1024 * 1024 },
      manifest: {
        name: '대역 서재',
        short_name: '대역 서재',
        description: '문헌을 원문·대역·번역·해석으로 옮기는 개인용 번역 서재',
        lang: 'ko',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f2f5f8',
        theme_color: '#1d5f8c',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      }
    })
  ]
});
