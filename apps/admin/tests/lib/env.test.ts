import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DEV_MAIN_SITE_URL,
  DEFAULT_PROD_MAIN_SITE_URL,
  resolveApiEndpoint,
  resolveDevEnvBadge,
  resolveMainSiteUrl,
} from '@/lib/env';

describe('admin env helpers', () => {
  it('resolveApiEndpoint 支持默认 /api 与跨子域绝对 HTTPS origin', () => {
    expect(resolveApiEndpoint(undefined)).toEqual({ url: '/api' });
    expect(resolveApiEndpoint('   ')).toEqual({ url: '/api' });
    expect(resolveApiEndpoint('https://api.moelian.orb.local')).toEqual({
      origin: 'https://api.moelian.orb.local',
      url: '/',
    });
    expect(resolveApiEndpoint('https://api.moelian.orb.local/v2/')).toEqual({
      origin: 'https://api.moelian.orb.local',
      url: '/v2',
    });
  });

  it('resolveMainSiteUrl 按环境提供默认值并规范化合法 HTTP(S) URL', () => {
    expect(resolveMainSiteUrl(undefined, true)).toBe(DEFAULT_DEV_MAIN_SITE_URL);
    expect(resolveMainSiteUrl(undefined, false)).toBe(DEFAULT_PROD_MAIN_SITE_URL);
    expect(resolveMainSiteUrl('https://moelian.orb.local/', true)).toBe(
      'https://moelian.orb.local',
    );
  });

  it('resolveDevEnvBadge 仅在开发态且为非 local 环境时返回大写徽章文案，生产态恒返回 null', () => {
    expect(resolveDevEnvBadge('sit', true)).toBe('SIT');
    expect(resolveDevEnvBadge('  staging  ', true)).toBe('STAGING');
    expect(resolveDevEnvBadge('local', true)).toBeNull();
    expect(resolveDevEnvBadge('LOCAL', true)).toBeNull();
    expect(resolveDevEnvBadge('   ', true)).toBeNull();
    expect(resolveDevEnvBadge(undefined, true)).toBeNull();
    expect(resolveDevEnvBadge('sit', false)).toBeNull();
  });
});
