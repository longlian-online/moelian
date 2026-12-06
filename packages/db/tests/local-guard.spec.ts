import { describe, expect, it } from 'vitest';

import {
  assertLocalDatabaseUrl,
  buildDefaultLocalDatabaseUrl,
  DEFAULT_LOCAL_DB_PORT,
  isLocalDatabaseUrl,
} from '../src/local-guard.ts';

describe('local-guard 本地数据库白名单', () => {
  it('buildDefaultLocalDatabaseUrl 使用默认 55432 端口并支持覆写', () => {
    expect(DEFAULT_LOCAL_DB_PORT).toBe(55_432);
    expect(buildDefaultLocalDatabaseUrl()).toBe(
      'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
    );
    expect(buildDefaultLocalDatabaseUrl(55_439)).toBe(
      'postgresql://moelian:moelian@127.0.0.1:55439/moelian?schema=public',
    );
  });

  it.each([
    'postgresql://moelian:moelian@localhost:5432/moelian',
    'postgresql://moelian:moelian@127.0.0.1:55432/moelian?schema=public',
    'postgresql://moelian:moelian@[::1]:5432/moelian',
    'postgres://moelian:moelian@postgres:5432/moelian',
    'postgresql://moelian:moelian@postgres.moelian.orb.local:5432/moelian',
    'postgresql://moelian:moelian@host.orb.internal:55432/moelian',
    'postgresql://moelian:moelian@host.docker.internal:55432/moelian',
    'postgresql://moelian:moelian@devbox.local:5432/moelian',
  ])('放行本地连接串：%s', (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(true);
    expect(assertLocalDatabaseUrl(url, '测试操作')).toBe(url);
  });

  it.each([
    '',
    'not-a-url',
    'http://localhost:5432/moelian',
    'postgresql://user:pass@sit-db.longlian.online:5432/moelian',
    'postgresql://user:pass@10.0.12.34:5432/moelian',
    'postgresql://user:pass@192.168.1.50:5432/moelian',
    'postgresql://user:pass@.local:5432/moelian',
    'postgresql://user:pass@.orb.local:5432/moelian',
    'postgresql://user:pass@localhost:5432/moelian?host=sit-db.example.com',
    'postgresql://user:pass@localhost:5432/moelian?HOST=sit-db.example.com',
    'postgresql://user:pass@127.0.0.1:55432/moelian?hostaddr=10.0.12.34',
    'postgresql://user:pass@localhost:5432/moelian?host=127.0.0.1',
  ])('拒绝远端、非法或含 ?host= / ?hostaddr= 覆写的连接串：%s', (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(false);
    expect(() => assertLocalDatabaseUrl(url, '本地重置')).toThrow('本地重置');
  });
});
