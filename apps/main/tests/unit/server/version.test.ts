import { afterEach, describe, expect, it, vi } from 'vitest';

import versionHandler from '../../../server/routes/version.json';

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

  it('路由处理器从 runtimeConfig 读取当前构建 buildId 与应用版本号', () => {
    useRuntimeConfigMock.mockReturnValue({
      app: {
        buildId: 'build-20261227',
      },
      public: {
        appVersion: '0.4.0',
      },
    });

    const fakeEvent = {} as Parameters<typeof versionHandler>[0];
    expect(versionHandler(fakeEvent)).toEqual({
      buildId: 'build-20261227',
      version: '0.4.0',
    });
    expect(useRuntimeConfigMock).toHaveBeenCalledWith(fakeEvent);
  });
});
