import { fileURLToPath } from 'node:url';

import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE } from '@moelian/upload-engine/core';

const SRC_DIR = fileURLToPath(new URL('./src', import.meta.url));
const API_PREFIX_RE = /^\/api/;
const HTTP_ORIGIN_RE = /^https?:\/\//i;

const parseOptionalPort = (raw: string | undefined): number | undefined => {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535 ? parsed : undefined;
};

const nonEmptyEnv = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
};

const resolvePreconnectOrigin = (raw: string | undefined): string | null => {
  const trimmed = nonEmptyEnv(raw);
  if (trimmed === undefined || !HTTP_ORIGIN_RE.test(trimmed)) {
    return null;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
};

const devHost = nonEmptyEnv(process.env.ADMIN_DEV_HOST);
const devPort = parseOptionalPort(process.env.ADMIN_DEV_PORT) ?? 5173;
const devHmrClientPort = parseOptionalPort(process.env.ADMIN_DEV_HMR_CLIENT_PORT);
const devApiProxyTarget =
  nonEmptyEnv(process.env.ADMIN_DEV_API_PROXY_TARGET) ?? 'http://127.0.0.1:3001';
const apiPreconnectOrigin = resolvePreconnectOrigin(process.env.VITE_API_BASE_URL);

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
    ...(apiPreconnectOrigin !== null
      ? [
          {
            name: 'moelian-api-preconnect',
            transformIndexHtml() {
              return [
                {
                  tag: 'link',
                  attrs: {
                    rel: 'preconnect',
                    href: apiPreconnectOrigin,
                    crossorigin: '',
                  },
                  injectTo: 'head' as const,
                },
              ];
            },
          },
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': SRC_DIR,
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-ui',
              tags: ['$initial'],
              test: /[\\/]node_modules[\\/](@heroui[\\/]|react-aria|react-stately|@react-aria[\\/]|@react-stately[\\/]|@react-types[\\/]|tailwind-variants|tailwind-merge)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-core',
              tags: ['$initial'],
              test: /[\\/]node_modules[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: [...UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE],
  },
  server: {
    port: devPort,
    strictPort: true,
    allowedHosts: ['.moelian.orb.local'],
    ...(devHost !== undefined ? { host: devHost } : {}),
    ...(devHmrClientPort !== undefined
      ? { hmr: { clientPort: devHmrClientPort, protocol: 'wss' } }
      : {}),
    proxy: {
      '/api': {
        target: devApiProxyTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(API_PREFIX_RE, ''),
        // apps/api 固定下发 Path=/auth，代理路径与域名须重写为同源 /api/auth 浏览器才会随刷新请求回传 Cookie
        cookieDomainRewrite: '',
        cookiePathRewrite: {
          '/auth': '/api/auth',
        },
      },
    },
  },
});
