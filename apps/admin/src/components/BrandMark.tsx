import { tv } from '@/lib/tv';

const BRAND_ICON_SRC = '/favicon-96x96.png';

type BrandMarkSize = 'sm' | 'md';

export interface BrandMarkProps {
  size?: BrandMarkSize;
  responsiveSuffix?: boolean;
  className?: string;
}

const brandMarkVariants = tv({
  slots: {
    root: 'inline-flex min-w-0 items-center',
    icon: 'shrink-0 object-contain select-none',
    label: 'flex min-w-0 items-baseline gap-1.5 whitespace-nowrap',
    name: 'text-base font-semibold tracking-tight text-foreground',
    suffix: 'text-xs font-medium text-accent',
  },
  variants: {
    size: {
      sm: {
        root: 'gap-1.5',
        icon: 'size-5 -translate-y-px',
      },
      md: {
        root: 'gap-2',
        icon: 'size-8 -translate-y-0.5',
      },
    },
    responsiveSuffix: {
      true: {
        suffix: `
          hidden
          @[11rem]:inline
        `,
      },
      false: {},
    },
  },
  defaultVariants: {
    size: 'sm',
    responsiveSuffix: false,
  },
});

const ICON_DIMENSION: Record<BrandMarkSize, number> = {
  sm: 20,
  md: 32,
};

export const BrandMark = ({ size = 'sm', responsiveSuffix = false, className }: BrandMarkProps) => {
  const styles = brandMarkVariants({ size, responsiveSuffix });
  const dimension = ICON_DIMENSION[size];

  return (
    <span className={styles.root({ className })}>
      <img
        alt=""
        aria-hidden="true"
        className={styles.icon()}
        decoding="async"
        height={dimension}
        src={BRAND_ICON_SRC}
        width={dimension}
      />
      <span className={styles.label()}>
        <span className={styles.name()}>moelian</span>
        <span className={styles.suffix()}>studio</span>
      </span>
    </span>
  );
};
