import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

/**
 * base ต้องตรงกับ URL จริงบนเซิร์ฟเวอร์ (ตอนนี้สมมติ /vc-insure/ — แก้ที่นี่ที่เดียวถ้าเปลี่ยน)
 * หน้าบ้านเรียกหลังบ้านผ่าน reverse proxy ที่ `/vc-insure/api` ทั้ง dev และ production (topology เดียวกัน)
 * dev: back-end รันด้วย `php -S 127.0.0.1:8020 -t back-end back-end/router.php`
 *      Vite proxy `/vc-insure/api` → back-end `/vc-insure` แล้วถอด Origin + แนบ X-Internal-Proxy-Key (ถ้าตั้ง DEV_PROXY_KEY)
 *      เหมือนที่ proxy ของเว็บเซิร์ฟเวอร์จริงทำ — ดู doc/DEPLOY-PROXY.md
 */
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  const devEnv = loadEnv(mode, import.meta.dirname, 'DEV_')
  const devTarget = devEnv.DEV_API_TARGET ?? 'http://127.0.0.1:8020'
  // ถ้า back-end ตั้ง INTERNAL_PROXY_SECRET (เช่นก๊อป .env ของ production มาใช้) ต้องส่งค่าเดียวกันที่นี่ ไม่งั้น login/health ได้ 403
  const devProxyKey = devEnv.DEV_PROXY_KEY ?? ''

  return {
    base: '/vc-insure/',
    plugins: [react()],
    resolve: {
      alias: { '@': resolve(import.meta.dirname, 'src') },
      // กัน React ซ้ำสองชุดบน Windows เมื่อตัวอักษรไดรฟ์ต่างตัวพิมพ์
      dedupe: ['react', 'react-dom'],
    },
    server: {
      port: 5180,
      strictPort: true,
      proxy: {
        '/vc-insure/api': {
          target: devTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/vc-insure\/api/, '/vc-insure'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq, req) => {
              proxyReq.removeHeader('origin')
              // เขียนทับ (ไม่ต่อท้ายของ client) เหมือน proxy จริง — ต้องตั้ง TRUSTED_PROXIES=127.0.0.1 ที่ back-end ถึงจะใช้ค่านี้
              proxyReq.setHeader('X-Forwarded-For', req.socket.remoteAddress ?? '')
              if (devProxyKey) proxyReq.setHeader('X-Internal-Proxy-Key', devProxyKey)
            })
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      globals: true,
      css: false,
    },
  }
})
