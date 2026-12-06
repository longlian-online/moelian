import type { ReactNode } from 'react';

import { cn, tv } from '@/lib/tv';

type WorkspaceMaxWidth = '4xl' | '6xl' | '7xl' | 'wide' | 'full';

export interface WorkspaceShellProps {
  readonly toolbar?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
  readonly maxWidth?: WorkspaceMaxWidth;
  readonly contained?: boolean;
  readonly className?: string;
  readonly toolbarClassName?: string;
  readonly bodyClassName?: string;
  readonly bodyInnerClassName?: string;
  readonly footerClassName?: string;
}

const maxWidthVariants = tv({
  base: 'mx-auto w-full',
  variants: {
    maxWidth: {
      '4xl': 'max-w-4xl',
      '6xl': 'max-w-6xl',
      '7xl': 'max-w-7xl',
      wide: 'max-w-360',
      full: 'max-w-none',
    },
  },
});

export const WorkspaceShell = ({
  toolbar,
  footer,
  children,
  maxWidth = '7xl',
  contained = false,
  className,
  toolbarClassName,
  bodyClassName,
  bodyInnerClassName,
  footerClassName,
}: WorkspaceShellProps) => {
  const widthClass = maxWidthVariants({ maxWidth });

  return (
    <div
      className={cn(
        `
          flex min-h-0 flex-1 flex-col
          lg:h-full lg:overflow-hidden
        `,
        className,
      )}
    >
      {toolbar !== undefined ? (
        <div
          className={cn(
            `
              shrink-0 border-b border-separator/75 bg-background/95 px-4 py-3
              sm:px-6
              lg:px-7
            `,
            toolbarClassName,
          )}
        >
          <div className={widthClass}>{toolbar}</div>
        </div>
      ) : null}

      <div
        className={cn(
          contained
            ? `
              flex min-h-0 flex-1 flex-col p-4
              sm:px-6
              lg:overflow-hidden lg:px-7
            `
            : `
              studio-scrollbar min-h-0 flex-1 px-4 py-5
              sm:px-6
              lg:overflow-y-auto lg:px-7
            `,
          bodyClassName,
        )}
      >
        <div
          className={cn(
            widthClass,
            contained && 'flex min-h-0 flex-1 flex-col',
            bodyInnerClassName,
          )}
        >
          {children}
        </div>
      </div>

      {footer !== undefined ? (
        <div
          className={cn(
            `
              shrink-0 border-t border-separator/80 bg-surface/95 px-4 py-2.5 backdrop-blur-xs
              sm:px-6
              lg:px-7
            `,
            footerClassName,
          )}
        >
          <div className={widthClass}>{footer}</div>
        </div>
      ) : null}
    </div>
  );
};
