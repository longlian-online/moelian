import { fileURLToPath } from 'node:url';

import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const SRC_DIR = fileURLToPath(new URL('./src', import.meta.url));
const API_PREFIX_RE = /^\/api/;

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    babel({
      presets: [reactCompilerPreset()],
    }),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': SRC_DIR,
    },
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        rewrite: (path) => path.replace(API_PREFIX_RE, ''),
        // apps/api 固定下发 Path=/auth，代理路径须重写为 /api/auth 浏览器才会随刷新请求回传 Cookie
        cookiePathRewrite: {
          '/auth': '/api/auth',
        },
      },
    },
  },
});
