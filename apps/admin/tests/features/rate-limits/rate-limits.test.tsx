import { toast } from '@heroui/react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  areDynamicConfigsEqual,
  diffDynamicRateLimitConfigs,
  normalizeRuleOverrideEntry,
  validateRateLimitRuleDraft,
} from '@/features/rate-limits/rate-limit-form';
import { RateLimitPage } from '@/features/rate-limits/RateLimitPage';
import { RateLimitSearchSchema } from '@/features/rate-limits/search';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { collectRateLimitCatalog, contract } from '@moelian/contracts';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitMetricsOutput,
  AdminRateLimitVersionsOutput,
} from '@moelian/contracts/admin';
import {
  DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
  DEFAULT_GLOBAL_RATE_LIMIT_RULE,
} from '@moelian/contracts/common';
import type { DynamicRateLimitConfig, RateLimitRule } from '@moelian/contracts/common';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse } from '../auth/auth-test-helpers';

const ROLLBACK_V1_PATH_RE = /\/admin\/rate-limits\/versions\/1\/rollback$/;

const SAMPLE_CATALOG = collectRateLimitCatalog(contract);
const SAMPLE_CATALOG_BY_KEY = new Map(SAMPLE_CATALOG.map((entry) => [entry.ruleKey, entry]));
const CHAPTER_KEY = 'public.chapters.getContent';
const SUGGEST_KEY = 'public.works.suggest';

const SAMPLE_LIVE_STATE: AdminRateLimitConfigState = {
  activeVersion: 2,
  config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
  catalog: SAMPLE_CATALOG,
  liveBudgets: [
    {
      ruleKey: CHAPTER_KEY,
      label: '章节阅读内容',
      unit: '话',
      currentHourRequests: 680,
      softLimit: 3000,
      degradedPerIpLimit: 4,
      hardLimit: 5000,
      budgetState: 'normal',
      blocked24h: 52,
    },
  ],
  note: '初始化策略目录',
  operatorNickname: '编辑小莲',
  updatedAt: '2026-12-30T10:30:00.000Z',
};

const SAMPLE_METRICS: AdminRateLimitMetricsOutput = {
  ruleKey: CHAPTER_KEY,
  ruleLabel: '章节阅读内容',
  unit: '话',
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
    totalRequests24h: 8420,
    peak7dHour: 1120,
    p957dHour: 890,
    eveningAvg7dHour: 640,
    blockRate7d: 0.0061,
  },
  trend: [
    {
      bucket: '2026123018',
      label: '18:00',
      requests: 480,
      blockedRequests: 6,
      peakHourRequests: 480,
    },
    {
      bucket: '2026123019',
      label: '19:00',
      requests: 620,
      blockedRequests: 12,
      peakHourRequests: 620,
    },
    {
      bucket: '2026123020',
      label: '20:00',
      requests: 680,
      blockedRequests: 34,
      peakHourRequests: 680,
    },
  ],
  versionMarkers: [
    {
      version: 2,
      bucket: '2026123018',
      createdAt: '2026-12-30T10:30:00.000Z',
      summary: '章节阅读内容: 10话/60s 冷却60s',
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
  topActiveIps: [
    {
      ip: '112.22.226.23',
      count: 820,
      peakPerMin: 10,
      blockedCount: 45,
    },
  ],
};

const SUGGEST_OVERRIDE_CONFIG: DynamicRateLimitConfig = {
  schemaVersion: 1,
  overrides: {
    [SUGGEST_KEY]: {
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 25, blockSeconds: 0 },
      globalHourlyBudget: null,
    },
  },
};

const SAMPLE_VERSIONS: AdminRateLimitVersionsOutput = {
  total: 2,
  items: [
    {
      version: 2,
      isActive: true,
      config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
      changedKeys: [],
      summary: '全部策略遵循契约默认值',
      note: '线上运行版本',
      operatorNickname: '编辑小莲',
      createdAt: '2026-12-30T10:30:00.000Z',
    },
    {
      version: 1,
      isActive: false,
      config: SUGGEST_OVERRIDE_CONFIG,
      changedKeys: [SUGGEST_KEY],
      summary: '获取作品关键词搜索联想: 25次/60s',
      note: '临时收紧搜索联想限流',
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

const resolveRequestUrl = (input: RequestInfo | URL): URL => {
  if (typeof input === 'string') {
    return new URL(input, 'http://localhost');
  }
  if (input instanceof URL) {
    return input;
  }
  return new URL(input.url, 'http://localhost');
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
      ruleKey: CHAPTER_KEY,
      metricsRange: '24h',
      domain: 'all',
      q: '',
      budgetOnly: false,
      overrideOnly: false,
    });
    expect(
      RateLimitSearchSchema.parse({
        tab: 'metrics',
        page: '2',
        ruleKey: SUGGEST_KEY,
        metricsRange: '7d',
        domain: 'public',
        q: 'suggest',
        budgetOnly: true,
      }),
    ).toEqual({
      tab: 'metrics',
      page: 2,
      ruleKey: SUGGEST_KEY,
      metricsRange: '7d',
      domain: 'public',
      q: 'suggest',
      budgetOnly: true,
      overrideOnly: false,
    });
    expect(
      RateLimitSearchSchema.parse({
        tab: 'unknown',
        page: -1,
        ruleKey: 'invalid key!',
        metricsRange: '30d',
        domain: 'bad',
      }),
    ).toEqual({
      tab: 'config',
      page: 1,
      ruleKey: CHAPTER_KEY,
      metricsRange: '24h',
      domain: 'all',
      q: '',
      budgetOnly: false,
      overrideOnly: false,
    });
  });

  it('校验单条规则草稿联动错误并准确生成按 ruleKey 维度的变更 diff', () => {
    expect(validateRateLimitRuleDraft(DEFAULT_GLOBAL_RATE_LIMIT_RULE).valid).toBe(true);
    expect(
      areDynamicConfigsEqual(DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG, {
        schemaVersion: 1,
        overrides: {},
      }),
    ).toBe(true);

    const invalid = validateRateLimitRuleDraft({
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 6, blockSeconds: 0 },
      globalHourlyBudget: {
        enabled: true,
        softLimit: 6000,
        degradedPerIpLimit: 8,
        hardLimit: 5000,
      },
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.fieldErrors.degradedPerIpLimit).toBe('降级单 IP 上限不能高于正常单 IP 窗口上限');
    expect(invalid.fieldErrors.hardLimit).toBe('小时硬熔断顶必须大于或等于软降级红线');

    const suggestEntry = SAMPLE_CATALOG_BY_KEY.get(SUGGEST_KEY);
    if (!suggestEntry) {
      throw new Error(`Missing catalog entry: ${SUGGEST_KEY}`);
    }
    const nextRule: RateLimitRule = {
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 25, blockSeconds: 30 },
      globalHourlyBudget: {
        enabled: true,
        softLimit: 2000,
        degradedPerIpLimit: 5,
        hardLimit: null,
      },
    };
    const nextOverrides = normalizeRuleOverrideEntry({}, suggestEntry, nextRule);
    const changes = diffDynamicRateLimitConfigs(
      DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
      { schemaVersion: 1, overrides: nextOverrides },
      SAMPLE_CATALOG_BY_KEY,
    );
    expect(changes).toEqual([
      {
        key: `${SUGGEST_KEY}.perIp`,
        ruleKey: SUGGEST_KEY,
        ruleLabel: suggestEntry.label,
        label: '单 IP 限流规则',
        before: '300 次/60s',
        after: '25 次/60s · 冷却 30s',
      },
      {
        key: `${SUGGEST_KEY}.budget`,
        ruleKey: SUGGEST_KEY,
        ruleLabel: suggestEntry.label,
        label: '全站小时预算阀',
        before: '未启用',
        after: '软 2,000 次/h → 5 次 · 无硬顶',
      },
    ]);
  });
});

describe('RateLimitPage', () => {
  it('展示契约自动派生的策略目录，支持筛选并通过统一抽屉给任意路由新增动态覆写后发布', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    let submittedPayload: unknown = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = resolveRequestMethod(input, init);

        if (url.pathname.endsWith('/admin/rate-limits/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (url.pathname.endsWith('/admin/rate-limits/metrics') && method === 'GET') {
          return jsonResponse(SAMPLE_METRICS);
        }
        if (url.pathname.endsWith('/admin/rate-limits/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (url.pathname.endsWith('/admin/rate-limits/config') && method === 'PUT') {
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
            config: SUGGEST_OVERRIDE_CONFIG,
            note: '收紧搜索联想限流',
          });
        }
        throw new Error(`Unexpected request: ${method} ${url.pathname}`);
      }),
    );

    renderRateLimitView('/rate-limits');

    expect(await screen.findByText('680 话')).toBeTruthy();
    expect(screen.getByText(`${SAMPLE_CATALOG.length} 条策略`)).toBeTruthy();

    // 打开策略说明抽屉并关闭
    await user.click(screen.getByRole('button', { name: '策略说明' }));
    expect(await screen.findByTestId('rate-limit-guide-drawer')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '关闭说明' }));

    // 按策略键搜索并打开「获取作品关键词搜索联想」的复用配置抽屉
    const searchInput = screen.getByRole('searchbox');
    await user.type(searchInput, 'suggest');
    const configBtn = await screen.findByRole('button', {
      name: '配置 获取作品关键词搜索联想 限流策略',
    });
    await user.click(configBtn);

    const drawer = await screen.findByTestId('rate-limit-rule-drawer');
    const maxReqInput = within(drawer).getByRole('textbox', { name: '窗口上限 (次)' });
    await user.clear(maxReqInput);
    await user.type(maxReqInput, '25');
    await user.tab();

    await user.click(within(drawer).getByRole('button', { name: '应用到草稿' }));

    const publishButton = await screen.findByRole('button', { name: '预览并发布' });
    await waitFor(() => {
      expect(publishButton.hasAttribute('disabled')).toBe(false);
    });
    await user.click(publishButton);

    const dialog = await screen.findByTestId('rate-limit-publish-dialog');
    expect(within(dialog).getByText('获取作品关键词搜索联想')).toBeTruthy();
    const noteBox = within(dialog).getByRole('textbox');
    await user.type(noteBox, '收紧搜索联想限流');
    await user.click(within(dialog).getByRole('button', { name: '确认发布' }));

    await waitFor(() => {
      expect(submittedPayload).toMatchObject({
        expectedVersion: 2,
        note: '收紧搜索联想限流',
        config: {
          schemaVersion: 1,
          overrides: {
            [SUGGEST_KEY]: {
              enabled: true,
              perIp: {
                windowSeconds: 60,
                maxRequests: 25,
                blockSeconds: 0,
              },
            },
          },
        },
      });
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已发布访问防护配置 v3');
  });

  it('支持查看按 ruleKey 复盘表及版本历史一键回滚', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    let rolledBackPath: string | null = null;
    const requestedMetricRuleKeys: Array<string> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = resolveRequestMethod(input, init);

        if (url.pathname.endsWith('/admin/rate-limits/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (url.pathname.endsWith('/admin/rate-limits/metrics') && method === 'GET') {
          const ruleKey = url.searchParams.get('ruleKey') ?? CHAPTER_KEY;
          requestedMetricRuleKeys.push(ruleKey);
          return jsonResponse(SAMPLE_METRICS);
        }
        if (url.pathname.endsWith('/admin/rate-limits/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (url.pathname.endsWith('/admin/rate-limits/versions/1/rollback') && method === 'POST') {
          rolledBackPath = url.pathname;
          return jsonResponse({
            ...SAMPLE_LIVE_STATE,
            activeVersion: 3,
            config: SUGGEST_OVERRIDE_CONFIG,
            note: '回滚至 v1',
          });
        }
        throw new Error(`Unexpected request: ${method} ${url.pathname}`);
      }),
    );

    renderRateLimitView('/rate-limits?tab=metrics');
    expect((await screen.findAllByText('112.22.226.23')).length).toBeGreaterThanOrEqual(1);
    expect(requestedMetricRuleKeys).toContain(CHAPTER_KEY);

    await user.click(screen.getByRole('tab', { name: '版本历史与回滚' }));
    expect(await screen.findByText('获取作品关键词搜索联想')).toBeTruthy();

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
