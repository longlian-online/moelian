import { Toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { domLayout, LazyMotion, MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { I18nProvider } from 'react-aria-components';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { queryClient } from '@/lib/query-client';

export interface AppProvidersProps {
  children: ReactNode;
}

export const AppProviders = ({ children }: AppProvidersProps) => (
  <I18nProvider locale="zh-CN">
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <LazyMotion features={domLayout} strict>
          <Toast.Provider placement="top" />
          {children}
          <ConfirmDialog />
        </LazyMotion>
      </MotionConfig>
    </QueryClientProvider>
  </I18nProvider>
);
