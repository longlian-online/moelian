import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { AppProviders } from '@/app/providers';
import { router } from '@/app/router';

import './styles/app.css';

// 将 99 kB 字体码表剥离出主阻塞样式，独立产出带内容哈希的长期 immutable CSS 分片。
void import('@fontsource-variable/noto-sans-sc/index.css');

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('缺少 #root 挂载节点');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);
