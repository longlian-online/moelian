import { toast } from '@heroui/react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  areRateLimitConfigsEqual,
  configToRateLimitFormValues,
  diffRateLimitConfigs,
  validateRateLimitFormValues,
} from '@/features/rate-limits/rate-limit-form';
import { RateLimitPage } from '@/features/rate-limits/RateLimitPage';
import { RateLimitSearchSchema } from '@/features/rate-limits/search';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitMetricsOutput,
  AdminRateLimitVersionsOutput,
} from '@moelian/contracts/admin';
import { DEFAULT_PUBLIC_RATE_LIMIT_CONFIG } from '@moelian/contracts/common';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse } from '../auth/auth-test-helpers';

const ROLLBACK_V1_PATH_RE = /\/admin\/rate-limits\/versions\/1\/rollback$/;

const SAMPLE_LIVE_STATE: AdminRateLimitConfigState = {
  activeVersion: 2,
  config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
  note: '上线单 IP 10 话 + 60 秒冷却',
  operatorNickname: '编辑小莲',
  updatedAt: '2026-12-30T10:30:00.000Z',
};

const SAMPLE_METRICS: AdminRateLimitMetricsOutput = {
  range: '24h',
  generatedAt: '2026-12-30T12:20:00.000Z',
  collectedHours: 48,
  summary: {
    currentHourRequests: 680,
    hourlySoftLimit: 3000,
    hourlyHardLimit: 5000,
    budgetState: 'normal',
    blocked24h: 52,
    blockedUniqueIps24h: 3,
    totalChapterRequests24h: 8420,
    workDetailBlocked24h: 4,
    peak7dHour: 1120,
    p957dHour: 890,
    eveningAvg7dHour: 640,
    blockRate7d: 0.0061,
  },
  trend: [
    {
      bucket: '2026123018',
      label: '18:00',
      chapterRequests: 480,
      blockedChapterRequests: 6,
      peakHourRequests: 480,
    },
    {
      bucket: '2026123019',
      label: '19:00',
      chapterRequests: 620,
      blockedChapterRequests: 12,
      peakHourRequests: 620,
    },
    {
      bucket: '2026123020',
      label: '20:00',
      chapterRequests: 680,
      blockedChapterRequests: 34,
      peakHourRequests: 680,
    },
  ],
  versionMarkers: [
    {
      version: 2,
      bucket: '2026123018',
      createdAt: '2026-12-30T10:30:00.000Z',
      summary: '章节 10 话/60s · 冷却 60s',
      note: '上线单 IP 10 话 + 60 秒冷却',
    },
  ],
  topBlockedIps: [
    {
      ip: '112.22.226.23',
      count: 45,
      lastHitAt: '2026-12-30T12:18:00.000Z',
    },
  ],
  topChapterIps: [
    {
      ip: '112.22.226.23',
      count: 820,
      peakPerMin: 10,
      blockedCount: 45,
    },
  ],
};

const SAMPLE_VERSIONS: AdminRateLimitVersionsOutput = {
  total: 2,
  items: [
    {
      version: 2,
      isActive: true,
      config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      note: '线上运行版本',
      operatorNickname: '编辑小莲',
      createdAt: '2026-12-30T10:30:00.000Z',
    },
    {
      version: 1,
      isActive: false,
      config: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
        chapterPerIp: {
          ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
          maxRequests: 15,
        },
      },
      note: '初始放宽观察版本',
      operatorNickname: '站务阿葵',
      createdAt: '2026-12-29T10:00:00.000Z',
    },
  ],
};

const renderRateLimitView = (initialUrl = '/rate-limits') =>
  renderAdminPage({
    route: 'rateLimits',
    component: RateLimitPage,
    initialUrl,
  });

const resolveRequestPathname = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return new URL(input, 'http://localhost').pathname;
  }
  if (input instanceof URL) {
    return input.pathname;
  }
  return new URL(input.url, 'http://localhost').pathname;
};

const resolveRequestMethod = (input: RequestInfo | URL, init?: RequestInit): string => {
  if (init?.method !== undefined) {
    return init.method.toUpperCase();
  }
  if (input instanceof Request) {
    return input.method.toUpperCase();
  }
  return 'GET';
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('RateLimitSearchSchema & rate-limit-form', () => {
  it('校验查询参数并在非法输入时回退默认值', () => {
    expect(RateLimitSearchSchema.parse({})).toEqual({
      tab: 'config',
      page: 1,
      metricsRange: '24h',
    });
    expect(
      RateLimitSearchSchema.parse({
        tab: 'metrics',
        page: '2',
        metricsRange: '7d',
      }),
    ).toEqual({
      tab: 'metrics',
      page: 2,
      metricsRange: '7d',
    });
    expect(
      RateLimitSearchSchema.parse({
        tab: 'unknown',
        page: -1,
        metricsRange: '30d',
      }),
    ).toEqual({
      tab: 'config',
      page: 1,
      metricsRange: '24h',
    });
  });

  it('映射跨字段校验错误并准确生成变更 diff', () => {
    const valid = configToRateLimitFormValues(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG, '正常发布');
    expect(validateRateLimitFormValues(valid)).toBeUndefined();
    expect(
      areRateLimitConfigsEqual(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG, {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      }),
    ).toBe(true);

    const invalid = validateRateLimitFormValues({
      ...valid,
      chapterMaxRequests: 6,
      budgetDegradedPerIpLimit: 8,
      budgetHourlySoftLimit: 6000,
      budgetHourlyHardLimit: 5000,
    });
    expect(invalid?.fields.budgetDegradedPerIpLimit).toBe(
      '降级单 IP 上限不能高于正常单 IP 章节话数上限',
    );
    expect(invalid?.fields.budgetHourlyHardLimit).toBe('小时硬熔断顶必须大于或等于小时软降级红线');

    expect(
      diffRateLimitConfigs(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG, {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
        chapterPerIp: {
          ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
          maxRequests: 12,
        },
        chapterGlobalBudget: {
          ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterGlobalBudget,
          hourlyHardLimit: null,
        },
      }),
    ).toEqual([
      {
        key: 'chapterPerIp.maxRequests',
        label: '章节窗口话数上限',
        before: '10 话',
        after: '12 话',
      },
      {
        key: 'chapterGlobalBudget.hourlyHardLimit',
        label: '小时硬熔断顶',
        before: '5,000 话/h',
        after: '关闭（仅软降级）',
      },
    ]);
  });
});

describe('RateLimitPage', () => {
  it('渲染实时水位、7 日基线参考、修改参数并通过发布弹窗提交新版本', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    let submittedPayload: unknown = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const pathname = resolveRequestPathname(input);
        const method = resolveRequestMethod(input, init);

        if (pathname.endsWith('/admin/rate-limits/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (pathname.endsWith('/admin/rate-limits/metrics') && method === 'GET') {
          return jsonResponse(SAMPLE_METRICS);
        }
        if (pathname.endsWith('/admin/rate-limits/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (pathname.endsWith('/admin/rate-limits/config') && method === 'PUT') {
          const rawBody =
            typeof init?.body === 'string'
              ? init.body
              : input instanceof Request
                ? await input.text()
                : '{}';
          submittedPayload = JSON.parse(rawBody);
          return jsonResponse({
            ...SAMPLE_LIVE_STATE,
            activeVersion: 3,
            config: {
              ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
              chapterPerIp: {
                ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
                maxRequests: 11,
              },
            },
            note: '放宽 1 话观察',
          });
        }
        throw new Error(`Unexpected request: ${method} ${pathname}`);
      }),
    );

    renderRateLimitView('/rate-limits');

    expect(await screen.findByText('680 话')).toBeTruthy();
    expect(screen.getByText('已采集 48/168h')).toBeTruthy();
    expect(screen.getByText('1,120 话/h')).toBeTruthy();

    // 打开策略说明抽屉
    await user.click(screen.getByRole('button', { name: '策略说明' }));
    expect(await screen.findByTestId('rate-limit-guide-drawer')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '关闭说明' }));

    // 调整章节窗口话数上限 10 -> 11
    const maxReqInput = screen.getByRole('textbox', { name: '窗口话数上限' });
    await user.clear(maxReqInput);
    await user.type(maxReqInput, '11');
    await user.tab();

    const publishButton = await screen.findByRole('button', { name: '预览并发布' });
    await waitFor(() => {
      expect(publishButton.hasAttribute('disabled')).toBe(false);
    });
    await user.click(publishButton);

    const dialog = await screen.findByTestId('rate-limit-publish-dialog');
    expect(within(dialog).getByText('章节窗口话数上限')).toBeTruthy();
    const noteBox = within(dialog).getByRole('textbox');
    await user.type(noteBox, '放宽 1 话观察');
    await user.click(within(dialog).getByRole('button', { name: '确认发布' }));

    await waitFor(() => {
      expect(submittedPayload).toMatchObject({
        note: '放宽 1 话观察',
        config: {
          chapterPerIp: {
            maxRequests: 11,
          },
        },
      });
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已发布访问防护配置 v3');
  });

  it('支持查看流量与拦截复盘表及版本历史一键回滚', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    let rolledBackPath: string | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const pathname = resolveRequestPathname(input);
        const method = resolveRequestMethod(input, init);

        if (pathname.endsWith('/admin/rate-limits/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (pathname.endsWith('/admin/rate-limits/metrics') && method === 'GET') {
          return jsonResponse(SAMPLE_METRICS);
        }
        if (pathname.endsWith('/admin/rate-limits/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (pathname.endsWith('/admin/rate-limits/versions/1/rollback') && method === 'POST') {
          rolledBackPath = pathname;
          return jsonResponse({
            ...SAMPLE_LIVE_STATE,
            activeVersion: 3,
            config: SAMPLE_VERSIONS.items[1]?.config ?? DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
            note: '回滚至 v1',
          });
        }
        throw new Error(`Unexpected request: ${method} ${pathname}`);
      }),
    );

    renderRateLimitView('/rate-limits?tab=metrics');
    expect((await screen.findAllByText('112.22.226.23')).length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('tab', { name: '版本历史与回滚' }));
    const rollbackBtn = await screen.findByRole('button', { name: '回滚至访问防护版本 v1' });
    await user.click(rollbackBtn);

    const confirmBtn = await screen.findByRole('button', { name: '确认回滚' });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(rolledBackPath).toMatch(ROLLBACK_V1_PATH_RE);
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已回滚并发布为 v3');
  });
});
