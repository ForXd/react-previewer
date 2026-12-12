import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { previewModules } from './scripts/previewModules.ts'

const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    previewModules(),
    {
      name: 'workbench-assets',
      // The demo always opens a Babel preview. Start both downloads with the
      // page while keeping library consumers and optional compilers lazy.
      transformIndexHtml(_, { bundle }) {
        return Object.values(bundle ?? {}).flatMap(chunk => {
          if (chunk.type !== 'chunk' ||
              !chunk.facadeModuleId?.startsWith('\0virtual:preview-')) return []
          return [{
            tag: 'link',
            attrs: { rel: 'modulepreload', crossorigin: '', href: './' + chunk.fileName }
          }]
        })
      },
      // Recompressing a 28 MB WASM on every loopback request costs more than
      // the transfer. Keep content negotiation intact for non-local clients.
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          const address = req.socket.remoteAddress
          if ((address === '127.0.0.1' || address === '::1') && req.url?.endsWith('.wasm')) {
            res.setHeader('Content-Encoding', 'identity')
          }
          next()
        })
      }
    }
  ],
  server: {
    headers: crossOriginIsolationHeaders,
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'page',
  },
  base: command === 'serve' ? '/' : './'
}))
