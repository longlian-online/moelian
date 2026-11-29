import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import { createEvent } from 'h3';
import { describe, expect, it } from 'vitest';

import { sanitizeLogValue } from '#server/lib/log-fields';
import { resolveRequestRoute } from '#server/lib/request-route';
import { normalizeNuxtRouteTemplate } from '#shared/routeTemplate';

const SENSITIVE_PATTERN = /private|user:pass/;

const makeEvent = (url: string, matchedPath?: string, nuxtRoute?: string) => {
  const req = new IncomingMessage(new Socket());
  req.method = 'GET';
  req.url = url;
  const event = createEvent(req, new ServerResponse(req));
  if (matchedPath) event.context.matchedRoute = { path: matchedPath, handlers: {} };
  if (nuxtRoute) event.context.nuxtRoute = nuxtRoute;
  return event;
};

describe('日志字段脱敏', () => {
  it.each([
    'Authorization: Bearer private-token',
    'authorization=bearer\tprivate-token',
    'Bearer private-token',
  ])('完整过滤文本中的 Bearer 凭据：%s', (message) => {
    const result = sanitizeLogValue({ message, error: new Error(message) });
    expect(JSON.stringify(result)).not.toContain('private-token');
    expect(JSON.stringify(result)).toContain('[REDACTED]');
  });

  it('递归过滤凭据、请求体及带签名链接', () => {
    const result = sanitizeLogValue({
      authorization: 'Bearer private',
      metadata: { secretKey: 'private', password: 'private', count: 2 },
      body: { username: 'private' },
      message: 'failed https://user:pass@example.com/file?sign=private',
    });
    expect(JSON.stringify(result)).not.toMatch(SENSITIVE_PATTERN);
    expect(result).toMatchObject({ metadata: { count: 2 }, body: '[REDACTED]' });
  });

  it('保留异常堆栈并处理循环引用', () => {
    const metadata: Record<string, unknown> = { error: new Error('token=private') };
    metadata.self = metadata;
    const result = sanitizeLogValue(metadata);
    expect(result).toMatchObject({
      error: { name: 'Error', message: 'token=[REDACTED]', stack: expect.any(String) as unknown },
      self: '[Circular]',
    });
    expect(JSON.stringify(result)).not.toContain('private');
  });
});

describe('路由模板归一化与解析', () => {
  it('归一化 Vue Router 模板并过滤无效或通配路由', () => {
    expect(normalizeNuxtRouteTemplate('/')).toBe('/');
    expect(normalizeNuxtRouteTemplate('/manga/:id()/')).toBe('/manga/:id');
    expect(normalizeNuxtRouteTemplate('/novel/chapter/:id()')).toBe('/novel/chapter/:id');
    expect(normalizeNuxtRouteTemplate('/**')).toBeUndefined();
    expect(normalizeNuxtRouteTemplate('/:pathMatch(.*)*')).toBeUndefined();
    expect(normalizeNuxtRouteTemplate('')).toBeUndefined();
    expect(normalizeNuxtRouteTemplate('relative')).toBeUndefined();
  });

  it('优先使用精准 Nitro 路由，其次使用 SSR 模板和低基数白名单', () => {
    expect(
      resolveRequestRoute(makeEvent('/api/web/work/1?token=1', '/api/web/work/:id', '/ignored')),
    ).toBe('/api/web/work/:id');
    expect(resolveRequestRoute(makeEvent('/manga/42?from=home', '/**', '/manga/:id()'))).toBe(
      '/manga/:id',
    );
    expect(resolveRequestRoute(makeEvent('/unknown', '/**', 'unmatched'))).toBe('unmatched');
    expect(resolveRequestRoute(makeEvent('/login?from=admin', '/**'))).toBe('/login');
    expect(resolveRequestRoute(makeEvent('/admin/works/123?secret=1', '/**'))).toBe('/admin/**');
    expect(resolveRequestRoute(makeEvent('/admin', '/**'))).toBe('/admin/**');
    expect(resolveRequestRoute(makeEvent('/_nuxt/entry.abc.js?v=1'))).toBe('/_nuxt/**');
    expect(resolveRequestRoute(makeEvent('/icons/pwa-192.png'))).toBe('/icons/**');
    expect(resolveRequestRoute(makeEvent('/fonts/main.woff2'))).toBe('/fonts/**');
    expect(resolveRequestRoute(makeEvent('/favicon.ico?v=2'))).toBe('/favicon.ico');
    expect(resolveRequestRoute(makeEvent('/arbitrary/scan/path?a=1', '/**'))).toBe('unmatched');
  });
});
