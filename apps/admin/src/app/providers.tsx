import { Toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { domLayout, LazyMotion, MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { queryClient } from '@/lib/query-client';

export interface AppProvidersProps {
  readonly children: ReactNode;
}

export const AppProviders = ({ children }: AppProvidersProps) => (
  <QueryClientProvider client={queryClient}>
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domLayout} strict>
        <Toast.Provider placement="top end" />
        {children}
        <ConfirmDialog />
      </LazyMotion>
    </MotionConfig>
  </QueryClientProvider>
);
