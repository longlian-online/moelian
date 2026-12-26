import { afterEach, describe, expect, it, vi } from 'vitest';

import versionHandler, { buildAppVersionPayload } from '../../../server/routes/version.json';

const { useRuntimeConfigMock } = vi.hoisted(() => {
  const useRuntimeConfig = vi.fn<() => unknown>();
  vi.stubGlobal('defineEventHandler', <T>(handler: T) => handler);
  vi.stubGlobal('useRuntimeConfig', useRuntimeConfig);
  return {
    useRuntimeConfigMock: useRuntimeConfig,
  };
});

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: useRuntimeConfigMock,
}));

describe('version.json', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useRuntimeConfigMock.mockReset();
  });

  it('构建版本响应体包含 buildId 与 version', () => {
    expect(buildAppVersionPayload('build-abc', '0.3.0')).toEqual({
      buildId: 'build-abc',
      version: '0.3.0',
    });
  });

  it('路由处理器从 runtimeConfig 读取当前构建 buildId 与应用版本号', () => {
    useRuntimeConfigMock.mockReturnValue({
      app: {
        buildId: 'build-20261227',
      },
      public: {
        appVersion: '0.3.0',
      },
    });

    const fakeEvent = {} as Parameters<typeof versionHandler>[0];
    expect(versionHandler(fakeEvent)).toEqual({
      buildId: 'build-20261227',
      version: '0.3.0',
    });
    expect(useRuntimeConfigMock).toHaveBeenCalledWith(fakeEvent);
  });
});
