import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  stripSearchParams,
} from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { TAGS_SEARCH_DEFAULTS, TagsSearchSchema } from '@/features/tags/search';
import { createOptionalQueryTextSchema, createPageSearchSchema } from '@/lib/search-params';
import { MAX_INT32 } from '@moelian/contracts/common';

describe('createOptionalQueryTextSchema', () => {
  const target = z.string().min(1).max(12).optional();
  const schema = createOptionalQueryTextSchema(target);

  it('保留去首尾空格后的合法文本，并将 TanStack Router 解析出的数字与布尔还原为字符串', () => {
    expect(schema.parse('  白夜  ')).toBe('白夜');
    expect(schema.parse(123)).toBe('123');
    expect(schema.parse(0)).toBe('0');
    expect(schema.parse(true)).toBe('true');
    expect(schema.parse(false)).toBe('false');
  });

  it('将缺失值、纯空白、null、对象数组及超长字符串安全归一化为 undefined', () => {
    expect(schema.parse(undefined)).toBeUndefined();
    expect(schema.parse('')).toBeUndefined();
    expect(schema.parse('   \t\n ')).toBeUndefined();
    expect(schema.parse(null)).toBeUndefined();
    expect(schema.parse({ nested: true })).toBeUndefined();
    expect(schema.parse(['123'])).toBeUndefined();
    expect(schema.parse('a'.repeat(13))).toBeUndefined();
  });
});

describe('createPageSearchSchema', () => {
  const pageSchema = createPageSearchSchema();

  it('缺省为 1，接收数字与正整数字符串并在非法或溢出输入时回落 1', () => {
    expect(pageSchema.parse(undefined)).toBe(1);
    expect(pageSchema.parse(3)).toBe(3);
    expect(pageSchema.parse('12')).toBe(12);
    expect(pageSchema.parse(MAX_INT32)).toBe(MAX_INT32);

    expect(pageSchema.parse(0)).toBe(1);
    expect(pageSchema.parse(-5)).toBe(1);
    expect(pageSchema.parse(1.5)).toBe(1);
    expect(pageSchema.parse('007')).toBe(1);
    expect(pageSchema.parse('abc')).toBe(1);
    expect(pageSchema.parse(MAX_INT32 + 1)).toBe(1);
    expect(pageSchema.parse(true)).toBe(1);
  });
});

describe('TanStack Router stripSearchParams 协同', () => {
  it('默认参数在导航时自动从 URL 剥离，手敲 ?q=123 不丢失', async () => {
    const rootRoute = createRootRoute();
    const tagsRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/tags',
      validateSearch: TagsSearchSchema,
      search: {
        middlewares: [stripSearchParams(TAGS_SEARCH_DEFAULTS)],
      },
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([tagsRoute]),
      history: createMemoryHistory({ initialEntries: ['/tags?q=123&page=2'] }),
    });

    await router.load();
    expect(router.state.matches.at(-1)?.search).toEqual({
      kind: 'all',
      q: '123',
      page: 2,
    });

    await router.navigate({
      to: '/tags',
      search: { kind: 'all', page: 1, q: undefined },
    });
    expect(router.state.location.href).toBe('/tags');

    await router.navigate({
      to: '/tags',
      search: { kind: 'Genre', page: 1 },
    });
    expect(router.state.location.href).toBe('/tags?kind=Genre');
  });
});
