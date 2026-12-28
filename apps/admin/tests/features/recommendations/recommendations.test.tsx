import { toast } from '@heroui/react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  areRecommendationConfigsEqual,
  configToRecommendationFormValues,
  diffRecommendationConfigs,
  validateRecommendationFormValues,
} from '@/features/recommendations/recommendation-form';
import { RecommendationsPage } from '@/features/recommendations/RecommendationsPage';
import { RecommendationSearchSchema } from '@/features/recommendations/search';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type {
  AdminRecommendationConfigState,
  AdminRecommendationFeedPreviewOutput,
  AdminRecommendationHotPreviewOutput,
  AdminRecommendationMetricsOutput,
  AdminRecommendationVersionsOutput,
} from '@moelian/contracts/admin';
import {
  ContentType,
  DEFAULT_RECOMMENDATION_CONFIG,
  RECOMMENDATION_HEAT_REFRESH_JOB,
} from '@moelian/contracts/common';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse } from '../auth/auth-test-helpers';

const SAMPLE_LIVE_STATE: AdminRecommendationConfigState = {
  activeVersion: 2,
  config: DEFAULT_RECOMMENDATION_CONFIG,
  note: '初始化双路配比',
  operatorNickname: '编辑小莲',
  updatedAt: '2026-12-14T08:30:00.000Z',
  heatMeta: {
    computedAt: '2026-12-14T09:00:00.000Z',
    configVersion: 2,
    windowDays: 7,
    halfLifeDays: 3,
    counts: {
      all: 42,
      manga: 26,
      novel: 16,
    },
  },
};

const SAMPLE_VERSIONS: AdminRecommendationVersionsOutput = {
  total: 2,
  items: [
    {
      version: 2,
      isActive: true,
      config: DEFAULT_RECOMMENDATION_CONFIG,
      note: '线上运行版本',
      operatorNickname: '编辑小莲',
      createdAt: '2026-12-14T08:30:00.000Z',
    },
    {
      version: 1,
      isActive: false,
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        weights: { latest: 70, hot: 30 },
      },
      note: '冷启动偏重最新路',
      operatorNickname: '站务阿葵',
      createdAt: '2026-12-13T10:00:00.000Z',
    },
  ],
};

const SAMPLE_FEED_PREVIEW: AdminRecommendationFeedPreviewOutput = {
  live: {
    sourceCounts: { latest: 1, hot: 1, interest: 0 },
    fallbackCount: 0,
    items: [
      {
        position: 1,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
        work: {
          id: 101,
          title: '白夜回声',
          author: '春野雪',
          coverUrl: null,
          contentType: ContentType.Manga,
        },
      },
      {
        position: 2,
        recallSource: 'hot',
        intendedSource: 'hot',
        isFallback: false,
        score: 88.5,
        work: {
          id: 102,
          title: '梅雨季的信笺',
          author: '夏川晴',
          coverUrl: 'https://cdn.moelian.test/covers/102.webp',
          contentType: ContentType.Novel,
        },
      },
    ],
  },
  draft: {
    sourceCounts: { latest: 2, hot: 0, interest: 0 },
    fallbackCount: 1,
    items: [
      {
        position: 1,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
        work: {
          id: 101,
          title: '白夜回声',
          author: '春野雪',
          coverUrl: null,
          contentType: ContentType.Manga,
        },
      },
      {
        position: 2,
        recallSource: 'latest',
        intendedSource: 'hot',
        isFallback: true,
        score: null,
        work: {
          id: 103,
          title: '潮汐与柠檬糖',
          author: '秋山凛',
          coverUrl: null,
          contentType: ContentType.Manga,
        },
      },
    ],
  },
};

const SAMPLE_HOT_PREVIEW: AdminRecommendationHotPreviewOutput = {
  computedAt: '2026-12-14T09:15:00.000Z',
  items: [
    {
      draftRank: 1,
      liveRank: 3,
      rankDelta: 2,
      draftScore: 126.4,
      liveScore: 94.2,
      work: {
        id: 102,
        title: '梅雨季的信笺',
        author: '夏川晴',
        coverUrl: null,
        contentType: ContentType.Novel,
      },
    },
    {
      draftRank: 2,
      liveRank: null,
      rankDelta: null,
      draftScore: 64.0,
      liveScore: null,
      work: {
        id: 105,
        title: '冬日茶话会',
        author: '白川星',
        coverUrl: null,
        contentType: ContentType.Manga,
      },
    },
  ],
};

const renderRecommendationsView = (initialUrl = '/recommendations') =>
  renderAdminPage({
    route: 'recommendations',
    component: RecommendationsPage,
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

describe('RecommendationSearchSchema & recommendation-form', () => {
  it('校验查询参数并在非法输入时安全回退默认 tab 与首页', () => {
    expect(RecommendationSearchSchema.parse({})).toEqual({
      tab: 'config',
      page: 1,
      metricsRange: '7d',
      metricsScope: 'ALL',
    });
    expect(
      RecommendationSearchSchema.parse({
        tab: 'metrics',
        page: '3',
        metricsRange: '24h',
        metricsScope: 'MANGA',
      }),
    ).toEqual({
      tab: 'metrics',
      page: 3,
      metricsRange: '24h',
      metricsScope: 'MANGA',
    });
    expect(
      RecommendationSearchSchema.parse({
        tab: 'invalid',
        page: -2,
        metricsRange: 'bad',
        metricsScope: 'bad',
      }),
    ).toEqual({
      tab: 'config',
      page: 1,
      metricsRange: '7d',
      metricsScope: 'ALL',
    });
  });

  it('复用契约 Zod Schema 映射字段级错误并精确比对配置相等性', () => {
    const valid = configToRecommendationFormValues(DEFAULT_RECOMMENDATION_CONFIG, '正常发布');
    expect(validateRecommendationFormValues(valid)).toBeUndefined();
    expect(
      areRecommendationConfigsEqual(DEFAULT_RECOMMENDATION_CONFIG, {
        ...DEFAULT_RECOMMENDATION_CONFIG,
      }),
    ).toBe(true);

    const invalid = validateRecommendationFormValues({
      ...valid,
      latestWeight: 70,
      hotWeight: 40,
      hotWindowDays: 0,
    });
    expect(invalid?.fields.hotWeight).toBe('最新路与热度路占比之和必须为 100%');
    expect(invalid?.fields.hotWindowDays).toBe('最少 1 天');

    expect(
      diffRecommendationConfigs(DEFAULT_RECOMMENDATION_CONFIG, {
        ...DEFAULT_RECOMMENDATION_CONFIG,
      }),
    ).toEqual([]);
    expect(
      diffRecommendationConfigs(DEFAULT_RECOMMENDATION_CONFIG, {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        weights: { latest: 65, hot: 35 },
        hot: {
          ...DEFAULT_RECOMMENDATION_CONFIG.hot,
          windowDays: 14,
        },
      }),
    ).toEqual([
      {
        key: 'weights.latest',
        label: '最新路占比',
        before: '60%',
        after: '65%',
        scope: 'realtime',
      },
      {
        key: 'weights.hot',
        label: '热度路占比',
        before: '40%',
        after: '35%',
        scope: 'realtime',
      },
      {
        key: 'hot.windowDays',
        label: '统计窗口',
        before: '7 天',
        after: '14 天',
        scope: 'heat_refresh',
      },
    ]);
  });
});

describe('RecommendationsPage', () => {
  it('渲染 KPI 概览卡、双路联动 NumberField 并支持发布新配置与手动重算热度榜', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    let submittedPayload: unknown = null;
    let triggeredJobPath: string | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const pathname = resolveRequestPathname(input);
        const method = resolveRequestMethod(input, init);

        if (pathname.endsWith('/admin/recommendations/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (pathname.endsWith('/admin/recommendations/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (pathname.endsWith('/admin/recommendations/config') && method === 'PUT') {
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
              ...DEFAULT_RECOMMENDATION_CONFIG,
              weights: { latest: 65, hot: 35 },
            },
            note: '上调最新路曝光',
          });
        }
        if (
          pathname.endsWith(`/admin/jobs/${RECOMMENDATION_HEAT_REFRESH_JOB}/trigger`) &&
          method === 'POST'
        ) {
          triggeredJobPath = pathname;
          return jsonResponse({
            name: RECOMMENDATION_HEAT_REFRESH_JOB,
            status: 'completed',
            durationMs: 128,
          });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    renderRecommendationsView();

    expect(await screen.findByText('v2')).toBeTruthy();
    expect(screen.getByTestId('recommendation-live-ratio').textContent).toBe('60%:40%');
    expect(screen.getByText('42 部')).toBeTruthy();
    expect(screen.getByText('当前参数与线上 v2 一致')).toBeTruthy();
    expect(screen.getByRole('button', { name: '保存并发布' }).hasAttribute('disabled')).toBe(true);

    const latestInput = screen.getByRole('textbox', { name: '最新路占比 (%)' });
    const hotInput = screen.getByRole('textbox', { name: '热度路占比 (%)' });
    expect(latestInput).toHaveProperty('value', '60');
    expect(hotInput).toHaveProperty('value', '40');

    await user.clear(latestInput);
    await user.type(latestInput, '65');
    await user.tab();

    expect(latestInput).toHaveProperty('value', '65');
    expect(hotInput).toHaveProperty('value', '35');
    expect(screen.getByText('草稿未发布')).toBeTruthy();
    expect(screen.getByRole('button', { name: '保存并发布' }).hasAttribute('disabled')).toBe(false);

    await user.click(screen.getByRole('button', { name: '算法说明' }));
    const algorithmDialog = await screen.findByTestId('recommendation-algorithm-guide-dialog');
    expect(within(algorithmDialog).getByText('推荐算法说明')).toBeTruthy();
    expect(within(algorithmDialog).getByText('兴趣路（interest）')).toBeTruthy();
    expect(within(algorithmDialog).getByText('65%')).toBeTruthy();
    expect(within(algorithmDialog).getByText('25%')).toBeTruthy();
    await user.click(within(algorithmDialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.queryByTestId('recommendation-algorithm-guide-dialog')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '保存并发布' }));
    const publishDialog = await screen.findByTestId('recommendation-publish-dialog');
    expect(within(publishDialog).getByText('v2 → v3')).toBeTruthy();
    expect(within(publishDialog).getByText('最新路占比')).toBeTruthy();
    expect(within(publishDialog).getByText('65%')).toBeTruthy();

    const noteInput = within(publishDialog).getByRole('textbox', {
      name: '本次发布备注（选填）',
    });
    await user.type(noteInput, '上调最新路曝光');

    await user.click(within(publishDialog).getByRole('button', { name: '确认发布' }));

    await waitFor(() => {
      expect(submittedPayload).toEqual({
        config: {
          ...DEFAULT_RECOMMENDATION_CONFIG,
          weights: { latest: 65, hot: 35 },
        },
        note: '上调最新路曝光',
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('recommendation-publish-dialog')).toBeNull();
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已发布推荐配置 v3');

    await user.click(screen.getByRole('button', { name: '手动重算热度榜' }));
    await waitFor(() => {
      expect(triggeredJobPath).toContain(RECOMMENDATION_HEAT_REFRESH_JOB);
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('热度榜重算完成（耗时 128ms）');
  });

  it('首屏配置加载失败后点击重试立即展示同构骨架屏并恢复内容', async () => {
    const user = userEvent.setup();
    const retryDeferred = Promise.withResolvers<Response>();
    let configFetchCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const pathname = resolveRequestPathname(input);
        if (pathname.endsWith('/admin/recommendations/versions')) {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        configFetchCount += 1;
        if (configFetchCount === 1) {
          return new Response(JSON.stringify({ message: '配置读取失败' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return retryDeferred.promise;
      }),
    );

    renderRecommendationsView();
    const retryBtn = await screen.findByRole('button', { name: '重试' });

    await user.click(retryBtn);
    expect(await screen.findByTestId('recommendation-config-skeleton')).toBeTruthy();

    retryDeferred.resolve(jsonResponse(SAMPLE_LIVE_STATE));
    expect(await screen.findByText('42 部')).toBeTruthy();
  });

  it('草稿对比预览保留未发布参数草稿，并渲染推荐流双栏表格与热度榜试算排行', async () => {
    const user = userEvent.setup();
    let previewDraftLatestWeight: number | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const pathname = resolveRequestPathname(input);
        const method = resolveRequestMethod(input, init);

        if (pathname.endsWith('/admin/recommendations/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (pathname.endsWith('/admin/recommendations/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (pathname.endsWith('/admin/recommendations/preview/feed') && method === 'POST') {
          const rawBody =
            typeof init?.body === 'string'
              ? init.body
              : input instanceof Request
                ? await input.text()
                : '{}';
          const parsed = JSON.parse(rawBody) as {
            draftConfig: { weights: { latest: number } };
          };
          previewDraftLatestWeight = parsed.draftConfig.weights.latest;
          return jsonResponse(SAMPLE_FEED_PREVIEW);
        }
        if (pathname.endsWith('/admin/recommendations/preview/hot') && method === 'POST') {
          return jsonResponse(SAMPLE_HOT_PREVIEW);
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    renderRecommendationsView();
    const latestInput = await screen.findByRole('textbox', { name: '最新路占比 (%)' });

    await user.clear(latestInput);
    await user.type(latestInput, '75');
    await user.tab();

    await user.click(screen.getByRole('button', { name: '对比预览' }));
    expect(await screen.findByText('推荐流双路对比沙盒')).toBeTruthy();
    expect(screen.queryByText('离开当前页面？')).toBeNull();
    expect(screen.getByRole('textbox', { name: '模拟条数（1–50）' })).toHaveProperty('value', '20');
    expect(screen.getByRole('textbox', { name: '热度试算条数' })).toHaveProperty('value', '30');

    await user.click(screen.getByRole('button', { name: '运行双路对比' }));
    await waitFor(() => {
      expect(previewDraftLatestWeight).toBe(75);
    });

    const draftTable = await screen.findByRole('table', { name: '当前草稿配置推荐流预览' });
    expect(await within(draftTable).findByRole('link', { name: '潮汐与柠檬糖' })).toBeTruthy();
    expect(within(draftTable).getByText('兜底')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '试算热度榜' }));
    expect(await screen.findByRole('link', { name: '冬日茶话会' })).toBeTruthy();
    const hotTable = screen.getByRole('table', { name: '热度榜草稿试算结果' });
    expect(within(hotTable).getByText('新上榜')).toBeTruthy();
  });

  it('版本历史表格禁用当前生效版回滚，历史版本经二次确认后成功回滚', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    let rolledBackPath: string | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const pathname = resolveRequestPathname(input);
        const method = resolveRequestMethod(input, init);

        if (pathname.endsWith('/admin/recommendations/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (pathname.endsWith('/admin/recommendations/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (pathname.endsWith('/admin/recommendations/versions/1/rollback') && method === 'POST') {
          rolledBackPath = pathname;
          return jsonResponse({
            ...SAMPLE_LIVE_STATE,
            activeVersion: 3,
            config: {
              ...DEFAULT_RECOMMENDATION_CONFIG,
              weights: { latest: 70, hot: 30 },
            },
          });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    renderRecommendationsView('/recommendations?tab=versions');

    expect(await screen.findByText('冷启动偏重最新路')).toBeTruthy();
    const table = screen.getByRole('table', { name: '推荐配置版本历史' });

    const activeRollbackBtn = within(table).getByRole('button', { name: '回滚至配置版本 v2' });
    expect(activeRollbackBtn.hasAttribute('disabled')).toBe(true);

    const historyRollbackBtn = within(table).getByRole('button', { name: '回滚至配置版本 v1' });
    expect(historyRollbackBtn.hasAttribute('disabled')).toBe(false);

    await user.click(historyRollbackBtn);
    expect(await screen.findByText('回滚至配置版本 v1？')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '确认回滚' }));
    await waitFor(() => {
      expect(rolledBackPath).toContain('/admin/recommendations/versions/1/rollback');
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已回滚并发布为 v3');
  });

  it('效果复盘 Tab 展示核心指标、双路对比、诊断建议、顺位衰减并支持筛选与指标说明弹窗', async () => {
    const user = userEvent.setup();
    const requestedMetricsUrls: Array<string> = [];

    const sampleMetrics: AdminRecommendationMetricsOutput = {
      range: '7d',
      scope: 'ALL',
      generatedAt: '2026-12-27T12:00:00.000Z',
      summary: {
        impressions: 12000,
        clicks: 720,
        ctr: 6.0,
        chapterViews: 450,
        readRate: 62.5,
        chapterCompletions: 180,
        completeRate: 40.0,
        dismissCount: 48,
        dismissRate: 0.4,
        deltas: {
          impressionsPct: 12.5,
          ctrDiff: 0.8,
          readRateDiff: 3.1,
          dismissRateDiff: -0.05,
        },
      },
      channels: [
        {
          source: 'hot',
          configWeight: 50,
          actualShare: 36.2,
          impressions: 4344,
          clicks: 350,
          ctr: 8.06,
          chapterViews: 235,
          readRate: 67.14,
          chapterCompletions: 98,
          completeRate: 41.7,
        },
        {
          source: 'latest',
          configWeight: 50,
          actualShare: 63.8,
          impressions: 7656,
          clicks: 370,
          ctr: 4.83,
          chapterViews: 215,
          readRate: 58.11,
          chapterCompletions: 82,
          completeRate: 38.14,
        },
      ],
      trend: [
        {
          bucket: '2026-12-26',
          label: '12-26',
          hotImpressions: 2100,
          latestImpressions: 3800,
          hotCtr: 7.9,
          latestCtr: 4.7,
          hotReadRate: 66.5,
          latestReadRate: 57.8,
        },
        {
          bucket: '2026-12-27',
          label: '12-27',
          hotImpressions: 2244,
          latestImpressions: 3856,
          hotCtr: 8.2,
          latestCtr: 4.9,
          hotReadRate: 67.8,
          latestReadRate: 58.4,
        },
      ],
      versionMarkers: [
        {
          version: 2,
          bucket: '2026-12-27',
          createdAt: '2026-12-27T04:00:00.000Z',
          summary: '最新 50% / 热度 50% · 调高热榜',
          note: '调高热榜',
        },
      ],
      positions: [
        {
          bucketKey: '1-6',
          label: '第 1–6 位',
          clickShare: 54.0,
          hotCtr: 11.4,
          latestCtr: 7.2,
          hotImpressions: 2000,
          latestImpressions: 2200,
          totalClicks: 389,
        },
        {
          bucketKey: '7-12',
          label: '第 7–12 位',
          clickShare: 27.0,
          hotCtr: 7.8,
          latestCtr: 5.1,
          hotImpressions: 1200,
          latestImpressions: 2000,
          totalClicks: 194,
        },
      ],
      diagnostics: [
        {
          tone: 'warning',
          message: '热度路配置权重 50%，实际曝光占比 36.2%，触发最新路兜底。',
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const pathname = resolveRequestPathname(input);
        const method = resolveRequestMethod(input, init);
        const rawUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        if (pathname.endsWith('/admin/recommendations/config') && method === 'GET') {
          return jsonResponse(SAMPLE_LIVE_STATE);
        }
        if (pathname.endsWith('/admin/recommendations/versions') && method === 'GET') {
          return jsonResponse(SAMPLE_VERSIONS);
        }
        if (pathname.endsWith('/admin/recommendations/metrics') && method === 'GET') {
          requestedMetricsUrls.push(rawUrl);
          return jsonResponse(sampleMetrics);
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    renderRecommendationsView('/recommendations?tab=metrics');

    expect(await screen.findByText('12,000')).toBeTruthy();
    expect(screen.getByText('6.00%')).toBeTruthy();
    expect(screen.getByText('双路召回效果对比')).toBeTruthy();
    expect(
      screen.getByText('热度路配置权重 50%，实际曝光占比 36.2%，触发最新路兜底。'),
    ).toBeTruthy();
    expect(screen.getByText('顺位衰减分布')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '指标口径说明' }));
    const metricsDialog = await screen.findByTestId('recommendation-metrics-guide-dialog');
    expect(within(metricsDialog).getByText('效果复盘指标口径说明')).toBeTruthy();
    await user.click(within(metricsDialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.queryByTestId('recommendation-metrics-guide-dialog')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '漫画' }));
    await waitFor(() => {
      expect(requestedMetricsUrls.some((url) => url.includes('scope=MANGA'))).toBe(true);
    });
  });
});
