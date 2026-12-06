import { describe, expect, it } from 'vitest';

import { cn, tv } from '@/lib/tv';

describe('tv / cn · HeroUI 与自定义语义 Token 合并表', () => {
  it('cn 正确区分自定义字号 text-2xs 与语义文字色，不发生误删', () => {
    expect(cn('text-muted', 'text-2xs')).toBe('text-muted text-2xs');
    expect(cn('text-on-scrim/80', 'text-2xs')).toBe('text-on-scrim/80 text-2xs');
    expect(cn('text-2xs/relaxed', 'text-foreground')).toBe('text-2xs/relaxed text-foreground');
    expect(cn('text-xs', 'text-2xs')).toBe('text-2xs');
    expect(cn('px-3 py-2', false, null, undefined, 'px-0')).toBe('py-2 px-0');
  });

  it('cn 正确合并 HeroUI 扩展阴影、圆角与语义动效时长 Token', () => {
    expect(cn('shadow-xs', 'shadow-overlay')).toBe('shadow-overlay');
    expect(cn('shadow-overlay', 'shadow-surface')).toBe('shadow-surface');
    expect(cn('rounded-lg', 'rounded-field')).toBe('rounded-field');
    expect(cn('duration-press', 'duration-state')).toBe('duration-state');
    expect(cn('duration-size', 'duration-drawer')).toBe('duration-drawer');
  });

  it('tv 变体与 className 覆盖完整保留自定义语义刻度', () => {
    const badge = tv({
      base: 'rounded-field text-2xs text-foreground shadow-surface',
      variants: {
        tone: {
          accent: 'bg-accent-soft text-accent-soft-foreground',
          scrim: 'bg-scrim/65 text-on-scrim',
        },
      },
      defaultVariants: {
        tone: 'accent',
      },
    });

    const scrimBadge = badge({ tone: 'scrim', className: 'rounded-full text-xs shadow-overlay' });
    expect(scrimBadge).toContain('bg-scrim/65');
    expect(scrimBadge).toContain('text-on-scrim');
    expect(scrimBadge).toContain('text-xs');
    expect(scrimBadge).not.toContain('text-2xs');
    expect(scrimBadge).toContain('rounded-full');
    expect(scrimBadge).not.toContain('rounded-field');
    expect(scrimBadge).toContain('shadow-overlay');
    expect(scrimBadge).not.toContain('shadow-surface');
  });
});
