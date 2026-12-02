import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Политика безопасности контента — только для сборки (dev-сервер вставляет свои
// inline-скрипты). Скрипты — свои и telegram-web-app.js; запросы — только на
// свой сервер; картинки — свои, data/blob (фото) и тайлы карты. Если в
// приложение всё же попадёт чужая разметка, внешний скрипт не загрузится и
// не сможет отправить сессию на чужой сервер.
// frame-ancestors в <meta> не работает — и не нужен: Telegram Web встраивает приложение во фрейм.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const csp = (): Plugin => ({
  name: 'repeat-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
})

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), csp()],
  // Локально: npm run dev + python3 deploy/sync/server.py → /api уходит на сервер синка.
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  preview: { proxy: { '/api': 'http://127.0.0.1:8787' } },
})
