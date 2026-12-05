import { createORPCErrorFromJson, ORPCError } from '@orpc/client';
import { describe, expect, it } from 'vitest';

import {
  buildMainSiteWorkUrl,
  extractWorkErrorMessage,
  formatWorkCount,
} from '@/features/works/work-display';
import {
  countActiveWorkFilters,
  DEFAULT_WORKS_PAGE_SIZE,
  normalizeWorksSearch,
  toAdminWorkListQuery,
  WORKS_PAGE_SIZE_OPTIONS,
  WorksListSearchSchema,
  WorkStudioSearchSchema,
  WorkStudioTabSchema,
} from '@/features/works/work-search-params';
import { AdminWorkListQuerySchema } from '@moelian/contracts/admin';
import { APP_ERRORS } from '@moelian/contracts/errors';

describe('WorksListSearchSchema', () => {
  it('解析合法全维筛选、排序与分页参数并支持裸数字 ID 与单值/数组 tagIds', () => {
    expect(DEFAULT_WORKS_PAGE_SIZE).toBe(24);
    expect(WORKS_PAGE_SIZE_OPTIONS).toEqual([24, 48, 96]);

    expect(
      WorksListSearchSchema.parse({
        q: '  白夜  ',
        status: 'Published',
        contentType: 'Manga',
        lengthType: 'Long',
        serialStatus: 'Serializing',
        tagIds: ['3', 1, '3'],
        hasReadyDraft: 'true',
        hasClassification: true,
        sort: 'viewCount',
        order: 'asc',
        page: '2',
        pageSize: '48',
      }),
    ).toEqual({
      q: '白夜',
      status: 'Published',
      contentType: 'Manga',
      lengthType: 'Long',
      serialStatus: 'Serializing',
      tagIds: [3, 1],
      hasReadyDraft: true,
      hasClassification: true,
      sort: 'viewCount',
      order: 'asc',
      page: 2,
      pageSize: 48,
    });

    expect(WorksListSearchSchema.parse({ q: 42, tagIds: '7' })).toMatchObject({
      q: '42',
      tagIds: [7],
    });
  });

  it('非法枚举、超长关键词、越界 pageSize 与空白输入均安全降级为 undefined', () => {
    expect(
      WorksListSearchSchema.parse({
        q: '   ',
        status: 'InvalidStatus',
        contentType: 'Audio',
        lengthType: 'Huge',
        serialStatus: 'Paused',
        tagIds: ['abc'],
        hasReadyDraft: 'yes',
        hasClassification: 123,
        sort: 'unknownKey',
        order: 'sideways',
        page: '-1',
        pageSize: '999',
      }),
    ).toEqual({
      q: undefined,
      status: undefined,
      contentType: undefined,
      lengthType: undefined,
      serialStatus: undefined,
      tagIds: undefined,
      hasReadyDraft: undefined,
      hasClassification: undefined,
      sort: undefined,
      order: undefined,
      page: undefined,
      pageSize: undefined,
    });

    expect(WorksListSearchSchema.parse({ q: 'a'.repeat(101) }).q).toBeUndefined();
    expect(WorksListSearchSchema.parse({ tagIds: [] }).tagIds).toBeUndefined();
  });

  it('toAdminWorkListQuery 映射 pageSize -> limit 并将无 boundToTagId 的 bound 排序回退为 createdAt', () => {
    const parsed = WorksListSearchSchema.parse({
      sort: 'bound',
      hasReadyDraft: 'true',
      page: 3,
      pageSize: 48,
    });
    const query = toAdminWorkListQuery(parsed);

    expect(query).toEqual({
      page: 3,
      limit: 48,
      q: undefined,
      status: undefined,
      contentType: undefined,
      lengthType: undefined,
      serialStatus: undefined,
      tagIds: undefined,
      hasReadyDraft: true,
      hasClassification: undefined,
      sort: 'createdAt',
      order: 'desc',
    });
    expect(AdminWorkListQuerySchema.safeParse(query).success).toBe(true);
  });

  it('normalizeWorksSearch 清理默认值保持 URL 干净，countActiveWorkFilters 仅统计生效筛选维度', () => {
    const defaultSearch = WorksListSearchSchema.parse({
      page: 1,
      pageSize: 24,
      sort: 'createdAt',
      order: 'desc',
    });
    expect(normalizeWorksSearch(defaultSearch)).toEqual({
      q: undefined,
      status: undefined,
      contentType: undefined,
      lengthType: undefined,
      serialStatus: undefined,
      tagIds: undefined,
      hasReadyDraft: undefined,
      hasClassification: undefined,
      sort: undefined,
      order: undefined,
      page: undefined,
      pageSize: undefined,
    });
    expect(countActiveWorkFilters(defaultSearch)).toBe(0);

    const filteredSearch = WorksListSearchSchema.parse({
      q: '百合',
      status: 'Draft',
      tagIds: [1, 2],
      hasClassification: true,
      sort: 'chapterViewCount',
      order: 'desc',
    });
    expect(countActiveWorkFilters(filteredSearch)).toBe(4);
    expect(normalizeWorksSearch(filteredSearch)).toMatchObject({
      q: '百合',
      status: 'Draft',
      tagIds: [1, 2],
      hasClassification: true,
      sort: 'chapterViewCount',
      order: 'desc',
    });
  });
});

describe('WorkStudioSearchSchema', () => {
  it('默认落入 chapters Tab 并原样透传 Slice 7 与 Slice 8 子查询参数', () => {
    expect(WorkStudioTabSchema.options).toEqual([
      'chapters',
      'info',
      'classification',
      'analytics',
    ]);
    expect(WorkStudioSearchSchema.parse({})).toEqual({
      tab: 'chapters',
      q: undefined,
      status: undefined,
      order: undefined,
      preset: undefined,
      start: undefined,
      end: undefined,
      analyticsSort: undefined,
      analyticsOrder: undefined,
      analyticsPage: undefined,
    });

    expect(
      WorkStudioSearchSchema.parse({
        tab: 'analytics',
        q: '第1话',
        status: 'Draft',
        order: 'asc',
        preset: '30d',
        start: '2026-11-01',
        end: '2026-11-30',
        analyticsSort: 'completionRate',
        analyticsOrder: 'desc',
        analyticsPage: '2',
      }),
    ).toEqual({
      tab: 'analytics',
      q: '第1话',
      status: 'Draft',
      order: 'asc',
      preset: '30d',
      start: '2026-11-01',
      end: '2026-11-30',
      analyticsSort: 'completionRate',
      analyticsOrder: 'desc',
      analyticsPage: 2,
    });
  });

  it('非法 tab 回退至 chapters，非法日期与排序字段回退为 undefined', () => {
    expect(
      WorkStudioSearchSchema.parse({
        tab: 'invalid-tab',
        preset: '90d',
        start: '2026/11/01',
        end: '2026-02-30',
        analyticsSort: 'unknown',
        analyticsOrder: 'up',
        analyticsPage: '0',
      }),
    ).toEqual({
      tab: 'chapters',
      q: undefined,
      status: undefined,
      order: undefined,
      preset: undefined,
      start: undefined,
      end: undefined,
      analyticsSort: undefined,
      analyticsOrder: undefined,
      analyticsPage: undefined,
    });
  });
});

describe('work-display 工具函数', () => {
  it('按 contentType 拼接主站漫画与小说作品页链接并规范尾斜杠', () => {
    expect(buildMainSiteWorkUrl('http://localhost:3000/', 'Manga', 18)).toBe(
      'http://localhost:3000/manga/18',
    );
    expect(buildMainSiteWorkUrl('https://moelian.longlian.online///', 'Novel', 42)).toBe(
      'https://moelian.longlian.online/novel/42',
    );
  });

  it('按 Umami 进位门槛缩写阅读计数并处理边界值', () => {
    expect(formatWorkCount(-10)).toBe('0');
    expect(formatWorkCount(999)).toBe('999');
    expect(formatWorkCount(1_000)).toBe('1.00k');
    expect(formatWorkCount(9_994)).toBe('9.99k');
    expect(formatWorkCount(9_995)).toBe('10.0k');
    expect(formatWorkCount(99_950)).toBe('100k');
    expect(formatWorkCount(999_500)).toBe('1.0m');
    expect(formatWorkCount(999_950_000)).toBe('1.0b');
  });

  it('优先返回 isDefinedError 的域文案，未知错误安全回退至 fallback', () => {
    const definedError = createORPCErrorFromJson({
      defined: true,
      code: 'WORK_NO_PUBLISHED_CHAPTERS',
      message: APP_ERRORS.WORK_NO_PUBLISHED_CHAPTERS.message,
      data: undefined,
    });
    expect(extractWorkErrorMessage(definedError, '操作失败')).toBe(
      APP_ERRORS.WORK_NO_PUBLISHED_CHAPTERS.message,
    );

    const undefinedOrpcError = new ORPCError('INTERNAL_SERVER_ERROR', {
      message: 'internal detail',
    });
    expect(extractWorkErrorMessage(undefinedOrpcError, '操作失败')).toBe('操作失败');

    const internalError = new Error('raw database stack trace');
    expect(extractWorkErrorMessage(internalError, '操作失败')).toBe('操作失败');
  });
});
