import { tv } from '@/lib/tv';

/** 修正 HeroUI v3 Select.Trigger 覆写紧凑高度时的垂直居中与文字行高裁切。 */
export const studioSelectTriggerVariants = tv({
  base: 'items-center py-0 text-xs',
  variants: {
    size: {
      sm: 'h-8 min-h-8',
      md: 'h-9 min-h-9',
    },
  },
  defaultVariants: {
    size: 'sm',
  },
});

export const STUDIO_SELECT_VALUE_CLASS = 'truncate text-xs leading-none whitespace-nowrap';
