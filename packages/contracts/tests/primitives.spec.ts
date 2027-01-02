import { getOpenAPIMeta } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { adminBase, authBase, publicBase, userBase } from '../src/base';
import {
  AccountStatus,
  AccountStatusSchema,
  AdminResourceUploadType,
  AdminResourceUploadTypeSchema,
  AdminWorkSortKey,
  AdminWorkSortKeySchema,
  ContentType,
  ContentTypeSchema,
  countNovelWords,
  createPaginatedSchema,
  createPaginationQuerySchema,
  DAY_MS,
  formatSiteDate,
  formatSiteDateTime,
  INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
  IsoDateTimeSchema,
  isValidSiteDate,
  LengthType,
  LengthTypeSchema,
  MAX_IMAGE_CANVAS_EDGE,
  MAX_INT32,
  MAX_READER_CLASSIFICATION_GENRES,
  MIN_COMPLETE_ENDING_TAGS,
  MIN_READER_CLASSIFICATION_GENRES,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NovelIndexBlockSchema,
  NovelIndexSchema,
  parsePositiveInt32,
  PasswordSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublicWorkSort,
  PublicWorkSortSchema,
  PublishStatus,
  PublishStatusSchema,
  QueryBooleanSchema,
  QueryPositiveIntArraySchema,
  QueryStringArraySchema,
  ReadableNovelIndexSchema,
  ReaderClassificationScene,
  ReaderClassificationSceneSchema,
  resolveReaderClassificationScene,
  ResourceStatus,
  ResourceStatusSchema,
  ResourceType,
  ResourceTypeSchema,
  sceneRequiresEnding,
  SerialStatus,
  SerialStatusSchema,
  SITE_TIME_ZONE,
  SiteDateSchema,
  siteDayRange,
  siteDayStart,
  SortOrder,
  SortOrderSchema,
  splitClassificationTags,
  TagKind,
  TagKindSchema,
  TagMatchMode,
  TagMatchModeSchema,
  UsernameSchema,
  WorkTagBadgeSchema,
} from '../src/common';
import {
  APP_ERRORS,
  AUTH_ERRORS,
  DOMAIN_ERROR_STATUS_MAP,
  DOMAIN_ERRORS,
  ERROR_STATUS_MAP,
  INTERNAL_SERVER_ERROR_CODE,
  INTERNAL_SERVER_ERROR_MESSAGE,
  PUBLIC_ERRORS,
  resolveErrorStatus,
  resolveStandardErrorMessage,
  STANDARD_STATUS_TO_ERROR_CODE,
} from '../src/errors';

describe('enums', () => {
  it('导出与终态 Prisma 保持一致的枚举字面量及 Zod Schema', () => {
    expect(Object.values(AccountStatus)).toEqual(['Active', 'Disabled']);
    expect(Object.values(ContentType)).toEqual(['Manga', 'Novel']);
    expect(Object.values(LengthType)).toEqual(['Short', 'Medium', 'Long']);
    expect(Object.values(SerialStatus)).toEqual(['Serializing', 'Completed']);
    expect(Object.values(PublishStatus)).toEqual(['Draft', 'Published']);
    expect(Object.values(TagKind)).toEqual(['Genre', 'Ending']);
    expect(Object.values(ResourceType)).toEqual([
      'Avatar',
      'Cover',
      'ExtractManga',
      'ExtractNovel',
    ]);
    expect(Object.values(AdminResourceUploadType)).toEqual(['Avatar', 'Cover']);
    expect(Object.values(ResourceStatus)).toEqual(['Pending', 'Active', 'Deprecated']);
    expect(Object.values(ReaderClassificationScene)).toEqual([
      'FirstChapter',
      'SerialLatestChapter',
      'CompletedLastChapter',
    ]);
    expect(Object.values(SortOrder)).toEqual(['asc', 'desc']);
    expect(Object.values(TagMatchMode)).toEqual(['ANY', 'ALL']);
    expect(Object.values(PublicWorkSort)).toEqual(['UPDATE', 'PUBLISH']);
    expect(Object.values(AdminWorkSortKey)).toEqual([
      'createdAt',
      'lastChapterPublishedAt',
      'updatedAt',
      'title',
      'viewCount',
      'chapterViewCount',
      'bound',
    ]);

    expect(AccountStatusSchema.parse('Active')).toBe('Active');
    expect(ContentTypeSchema.parse('Manga')).toBe('Manga');
    expect(LengthTypeSchema.parse('Medium')).toBe('Medium');
    expect(SerialStatusSchema.parse('Completed')).toBe('Completed');
    expect(PublishStatusSchema.parse('Published')).toBe('Published');
    expect(TagKindSchema.parse('Ending')).toBe('Ending');
    expect(ResourceTypeSchema.parse('ExtractNovel')).toBe('ExtractNovel');
    expect(ResourceTypeSchema.safeParse('Manga').success).toBe(false);
    expect(AdminResourceUploadTypeSchema.parse('Cover')).toBe('Cover');
    expect(AdminResourceUploadTypeSchema.safeParse('ExtractManga').success).toBe(false);
    expect(ResourceStatusSchema.parse('Pending')).toBe('Pending');
    expect(ReaderClassificationSceneSchema.parse('FirstChapter')).toBe('FirstChapter');
    expect(SortOrderSchema.parse('desc')).toBe('desc');
    expect(TagMatchModeSchema.parse('ALL')).toBe('ALL');
    expect(PublicWorkSortSchema.parse('UPDATE')).toBe('UPDATE');
    expect(AdminWorkSortKeySchema.parse('lastChapterPublishedAt')).toBe('lastChapterPublishedAt');
    expect(AdminWorkSortKeySchema.safeParse('contentType').success).toBe(false);
  });
});

describe('primitives', () => {
  it('校验正整数 ID 与路径参数，并兼容 OpenAPI JSON Schema 转换', () => {
    expect(PositiveIntIdSchema.parse(1)).toBe(1);
    expect(PositiveIntIdSchema.parse(MAX_INT32)).toBe(MAX_INT32);
    expect(PositiveIntIdSchema.safeParse(0).success).toBe(false);
    expect(PositiveIntIdSchema.safeParse(MAX_INT32 + 1).success).toBe(false);
    expect(PositiveIntIdSchema.safeParse(1.5).success).toBe(false);

    expect(PositiveIntIdParamSchema.parse(42)).toBe(42);
    expect(PositiveIntIdParamSchema.parse('42')).toBe(42);
    expect(PositiveIntIdParamSchema.safeParse('0').success).toBe(false);
    expect(PositiveIntIdParamSchema.safeParse('01').success).toBe(false);
    expect(PositiveIntIdParamSchema.safeParse('2147483648').success).toBe(false);
    expect(PositiveIntIdParamSchema.safeParse('abc').success).toBe(false);

    const converter = new ZodToJsonSchemaConverter();
    const [paramJsonSchema] = converter.convert(PositiveIntIdParamSchema, 'input');
    expect(paramJsonSchema).toMatchObject({
      anyOf: [
        { type: 'integer', minimum: 1, maximum: MAX_INT32 },
        { type: 'string', pattern: '^[1-9]\\d*$' },
      ],
    });
  });

  it('校验单值/数组 query（含正整数数组）、布尔 query 与作品标签徽标', () => {
    expect(QueryStringArraySchema.parse('校园')).toEqual(['校园']);
    expect(QueryStringArraySchema.parse(['校园', '古风'])).toEqual(['校园', '古风']);

    expect(QueryPositiveIntArraySchema.parse(7)).toEqual([7]);
    expect(QueryPositiveIntArraySchema.parse('7')).toEqual([7]);
    expect(QueryPositiveIntArraySchema.parse(['1', '2'])).toEqual([1, 2]);
    expect(QueryPositiveIntArraySchema.parse([3, 4])).toEqual([3, 4]);
    expect(QueryPositiveIntArraySchema.safeParse('0').success).toBe(false);
    expect(QueryPositiveIntArraySchema.safeParse(['1', 'abc']).success).toBe(false);

    expect(QueryBooleanSchema.parse(true)).toBe(true);
    expect(QueryBooleanSchema.parse('true')).toBe(true);
    expect(QueryBooleanSchema.parse('false')).toBe(false);
    expect(QueryBooleanSchema.safeParse('yes').success).toBe(false);

    expect(WorkTagBadgeSchema.parse({ id: 1, name: 'HE', kind: 'Ending' })).toEqual({
      id: 1,
      name: 'HE',
      kind: 'Ending',
    });
    expect(NOVEL_INDEX_FILENAME).toBe('index.json');
    expect(MIN_COMPLETE_ENDING_TAGS).toBe(2);
    expect(parsePositiveInt32('1')).toBe(1);
    expect(parsePositiveInt32(String(MAX_INT32))).toBe(MAX_INT32);
    expect(parsePositiveInt32(String(MAX_INT32 + 1))).toBeNull();
    expect(parsePositiveInt32('0')).toBeNull();
    expect(parsePositiveInt32('01')).toBeNull();
  });

  it('修正用户名校验规则与报错文案，不再误提示密码规则', () => {
    expect(UsernameSchema.parse('admin_user')).toBe('admin_user');
    expect(UsernameSchema.parse('a'.repeat(6))).toBe('a'.repeat(6));
    expect(UsernameSchema.parse('a'.repeat(18))).toBe('a'.repeat(18));

    expect(UsernameSchema.safeParse('abcde').success).toBe(false);
    expect(UsernameSchema.safeParse('a'.repeat(19)).success).toBe(false);

    const invalidChar = UsernameSchema.safeParse('admin123');
    expect(invalidChar.success).toBe(false);
    const invalidCharMessage = invalidChar.success
      ? undefined
      : invalidChar.error.issues[0]?.message;
    expect(invalidCharMessage).toContain('用户名');
    expect(invalidCharMessage).not.toContain('密码');
  });

  it('修正密码最大长度为 18 并与报错文案保持一致', () => {
    expect(PasswordSchema.parse('Abc123')).toBe('Abc123');
    expect(PasswordSchema.parse('Abc1234567890123')).toBe('Abc1234567890123');
    expect(PasswordSchema.parse('Abc12345678901234')).toBe('Abc12345678901234');
    expect(PasswordSchema.parse('Abc12345678901234.')).toBe('Abc12345678901234.');

    expect(PasswordSchema.safeParse('Abc12').success).toBe(false);
    expect(PasswordSchema.safeParse('abcdef').success).toBe(false);
    expect(PasswordSchema.safeParse('ABCDEF').success).toBe(false);
    expect(PasswordSchema.safeParse('Abcdef').success).toBe(false);
    expect(PasswordSchema.safeParse('Abc123!').success).toBe(false);

    const tooLong = PasswordSchema.safeParse('Abc1234567890123456');
    expect(tooLong.success).toBe(false);
    const tooLongMessage = tooLong.success ? undefined : tooLong.error.issues[0]?.message;
    expect(tooLongMessage).toBe('密码不能多于18个字符');
  });
});

describe('novel', () => {
  it('校验小说索引结构并按去空白 Unicode 码位精确统计正文字数', () => {
    expect(NOVEL_INDEX_MAX_BYTES).toBe(10 * 1024 * 1024);

    const blocks = NovelIndexSchema.parse([
      { type: 'text', content: '  第一段\t文字\n  ' },
      { type: 'img', url: 'img_001' },
      { type: 'img', url: 'img_002', width: 1200, height: 1680 },
      { type: 'text', content: 'Hi 🌸 12' },
    ]);
    expect(blocks).toHaveLength(4);
    expect(blocks[2]).toEqual({ type: 'img', url: 'img_002', width: 1200, height: 1680 });
    // '第一段文字'(5) + 'Hi'(2) + '🌸'(1 Unicode code point) + '12'(2) = 10
    expect(countNovelWords(blocks)).toBe(10);
    expect(countNovelWords([{ type: 'img', url: 'only_img' }])).toBe(0);

    expect(NovelIndexBlockSchema.safeParse({ type: 'img', url: '../evil.png' }).success).toBe(
      false,
    );
    expect(NovelIndexSchema.safeParse([]).success).toBe(false);

    const incompleteDims = NovelIndexSchema.safeParse([
      { type: 'img', url: 'img_001', width: 800 },
    ]);
    expect(incompleteDims.success).toBe(false);
    const incompleteIssue = incompleteDims.success ? undefined : incompleteDims.error.issues[0];
    expect(incompleteIssue?.message).toBe(INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE);
    expect(incompleteIssue?.path).toEqual([0]);
    expect(NovelIndexSchema.safeParse([{ type: 'img', url: 'img_001', height: 600 }]).success).toBe(
      false,
    );
    expect(
      NovelIndexSchema.safeParse([
        { type: 'img', url: 'img_001', width: MAX_IMAGE_CANVAS_EDGE + 1, height: 600 },
      ]).success,
    ).toBe(false);

    expect(
      ReadableNovelIndexSchema.parse([
        { type: 'img', url: 'https://cdn.example.com/legacy.jpg', width: 800 },
        { type: 'img', url: 'img_002', width: 1200, height: 1680 },
      ]),
    ).toEqual([
      { type: 'img', url: 'https://cdn.example.com/legacy.jpg', width: 800 },
      { type: 'img', url: 'img_002', width: 1200, height: 1680 },
    ]);
  });
});

describe('pagination', () => {
  it('支持自定义默认值与最大条数，并构造统一 { items, total } 响应', () => {
    const querySchema = createPaginationQuerySchema({
      defaultPage: 1,
      defaultLimit: 24,
      maxLimit: 50,
    });

    expect(querySchema.parse({})).toEqual({ page: 1, limit: 24 });
    expect(querySchema.parse({ page: '3', limit: '50' })).toEqual({ page: 3, limit: 50 });
    expect(querySchema.safeParse({ page: 1, limit: 51 }).success).toBe(false);
    expect(querySchema.safeParse({ page: 0, limit: 20 }).success).toBe(false);

    const listSchema = createPaginatedSchema(z.object({ id: PositiveIntIdSchema }));
    expect(listSchema.parse({ items: [{ id: 1 }], total: 1 })).toEqual({
      items: [{ id: 1 }],
      total: 1,
    });
    expect(listSchema.safeParse({ items: [], total: -1 }).success).toBe(false);
  });
});

describe('time', () => {
  it('导出站点时区与天数常量并校验 UTC ISO 时间戳', () => {
    expect(SITE_TIME_ZONE).toBe('Asia/Shanghai');
    expect(DAY_MS).toBe(86_400_000);

    expect(IsoDateTimeSchema.parse('2026-11-29T12:34:56.000Z')).toBe('2026-11-29T12:34:56.000Z');
    expect(IsoDateTimeSchema.safeParse('2026-11-29').success).toBe(false);
    expect(IsoDateTimeSchema.safeParse('2026-11-29T12:34:56+08:00').success).toBe(false);
    expect(IsoDateTimeSchema.safeParse('not-a-date').success).toBe(false);
  });

  it('按站点时区格式化日期与日期时间，覆盖多输入类型、零点边界与非法输入', () => {
    const midnightUtc = '2026-11-30T16:00:00.000Z';
    const beforeMidnightUtc = '2026-11-30T15:59:59.999Z';
    const sampleDate = new Date('2026-11-29T16:30:45.000Z');

    expect(formatSiteDate(sampleDate)).toBe('2026-11-30');
    expect(formatSiteDate(midnightUtc)).toBe('2026-12-01');
    expect(formatSiteDate(sampleDate.getTime())).toBe('2026-11-30');

    expect(formatSiteDateTime(midnightUtc)).toBe('2026-12-01 00:00:00');
    expect(formatSiteDateTime(midnightUtc, 'minute')).toBe('2026-12-01 00:00');
    expect(formatSiteDateTime(beforeMidnightUtc)).toBe('2026-11-30 23:59:59');
    expect(formatSiteDateTime(beforeMidnightUtc, 'minute')).toBe('2026-11-30 23:59');
    expect(formatSiteDateTime(sampleDate)).toBe('2026-11-30 00:30:45');
    expect(formatSiteDateTime(sampleDate.getTime(), 'minute')).toBe('2026-11-30 00:30');

    expect(() => formatSiteDate('invalid-date')).toThrow(RangeError);
    expect(() => formatSiteDate(Number.NaN)).toThrow(RangeError);
    expect(() => formatSiteDateTime(new Date(Number.NaN))).toThrow(RangeError);
  });

  it('计算站点自然日边界与左闭右开 UTC 区间，并与站点时区保持一致', () => {
    const winterDayStart = siteDayStart('2026-12-01');
    expect(winterDayStart.toISOString()).toBe('2026-11-30T16:00:00.000Z');
    expect(formatSiteDateTime(winterDayStart)).toBe('2026-12-01 00:00:00');

    const summerDayStart = siteDayStart('2026-07-01');
    expect(summerDayStart.toISOString()).toBe('2026-06-30T16:00:00.000Z');
    expect(formatSiteDateTime(summerDayStart)).toBe('2026-07-01 00:00:00');

    const singleDay = siteDayRange('2026-12-01');
    expect(singleDay.start.toISOString()).toBe('2026-11-30T16:00:00.000Z');
    expect(singleDay.end.toISOString()).toBe('2026-12-01T16:00:00.000Z');

    const multiDay = siteDayRange('2026-11-29', '2026-12-01');
    expect(multiDay.start.toISOString()).toBe('2026-11-28T16:00:00.000Z');
    expect(multiDay.end.toISOString()).toBe('2026-12-01T16:00:00.000Z');
  });

  it('校验站点日期格式、闰年与非法日历日期', () => {
    expect(isValidSiteDate('2024-02-29')).toBe(true);
    expect(isValidSiteDate('2025-02-29')).toBe(false);
    expect(isValidSiteDate('2026-02-30')).toBe(false);
    expect(isValidSiteDate('2026-13-01')).toBe(false);
    expect(isValidSiteDate('2026-1-1')).toBe(false);

    expect(SiteDateSchema.parse('2024-02-29')).toBe('2024-02-29');
    expect(SiteDateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(SiteDateSchema.safeParse('2026/11/29').success).toBe(false);
  });
});

describe('reader-classification', () => {
  it('按 Tag.kind 动态分离结局标签与题材标签并判断结局完备性', () => {
    expect(MIN_READER_CLASSIFICATION_GENRES).toBe(1);
    expect(MAX_READER_CLASSIFICATION_GENRES).toBe(3);

    const complete = splitClassificationTags([
      { id: 1, name: '校园', kind: TagKind.Genre },
      { id: 2, name: 'OE', kind: TagKind.Ending },
      { id: 3, name: '古风', kind: TagKind.Genre },
      { id: 4, name: '自定义好结局', kind: TagKind.Ending },
    ]);

    expect(complete.genreTags).toEqual([
      { id: 1, name: '校园', kind: TagKind.Genre },
      { id: 3, name: '古风', kind: TagKind.Genre },
    ]);
    expect(complete.endingTags).toEqual([
      { id: 2, name: 'OE', kind: TagKind.Ending },
      { id: 4, name: '自定义好结局', kind: TagKind.Ending },
    ]);
    expect(complete.hasCompleteEndings).toBe(true);

    const incomplete = splitClassificationTags([
      { id: 1, name: '校园', kind: TagKind.Genre },
      { id: 2, name: 'HE', kind: TagKind.Ending },
    ]);
    expect(incomplete.hasCompleteEndings).toBe(false);
  });

  it('基于章节位置与连载状态判定采集场景', () => {
    const multiChapters = [{ id: 10 }, { id: 20 }, { id: 30 }];

    expect(resolveReaderClassificationScene(multiChapters, 10, 'Serializing')).toBe('FirstChapter');
    expect(resolveReaderClassificationScene(multiChapters, 20, 'Serializing')).toBeNull();
    expect(resolveReaderClassificationScene(multiChapters, 30, 'Serializing')).toBe(
      'SerialLatestChapter',
    );
    expect(resolveReaderClassificationScene(multiChapters, 30, 'Completed')).toBe(
      'CompletedLastChapter',
    );
    expect(resolveReaderClassificationScene([{ id: 99 }], 99, 'Completed')).toBe(
      'CompletedLastChapter',
    );
    expect(resolveReaderClassificationScene(multiChapters, 999, 'Completed')).toBeNull();
    expect(resolveReaderClassificationScene([], 10, 'Completed')).toBeNull();
    expect(resolveReaderClassificationScene(multiChapters, 10, undefined)).toBeNull();

    expect(sceneRequiresEnding('FirstChapter')).toBe(false);
    expect(sceneRequiresEnding('SerialLatestChapter')).toBe(false);
    expect(sceneRequiresEnding('CompletedLastChapter')).toBe(true);
  });
});

describe('errors and contract bases', () => {
  it('导出 28 个领域错误并全部映射到明确 HTTP 状态码', () => {
    expect(Object.keys(DOMAIN_ERRORS)).toHaveLength(28);
    expect(Object.keys(DOMAIN_ERROR_STATUS_MAP)).toHaveLength(28);
    expect(DOMAIN_ERROR_STATUS_MAP.CONFIG_VERSION_CONFLICT).toBe(409);
    expect(DOMAIN_ERRORS).not.toHaveProperty('USER_DISABLED');
    expect(DOMAIN_ERRORS).not.toHaveProperty('UPLOAD_BATCH_EXPIRED');
    expect(DOMAIN_ERRORS).not.toHaveProperty('CHAPTER_UPLOADING');
    expect(DOMAIN_ERRORS).not.toHaveProperty('STAGING_UNIT_EXPIRED');

    for (const code of Object.keys(APP_ERRORS)) {
      expect(resolveErrorStatus(code, -1)).not.toBe(-1);
    }

    expect(DOMAIN_ERROR_STATUS_MAP.ADMIN_DISABLED).toBe(403);
    expect(DOMAIN_ERROR_STATUS_MAP.CURRENT_PASSWORD_INVALID).toBe(400);
    expect(DOMAIN_ERROR_STATUS_MAP.ADMIN_SELF_ACTION_FORBIDDEN).toBe(403);
    expect(DOMAIN_ERROR_STATUS_MAP.LAST_ACTIVE_ADMIN_REQUIRED).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.WORK_NO_PUBLISHED_CHAPTERS).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.WORK_CONTENT_TYPE_LOCKED).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.MULTIPLE_ENDING_TAGS).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.TAG_KIND_LOCKED).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.CHAPTER_ORDER_STALE).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.RESOURCE_INVALID).toBe(400);
    expect(DOMAIN_ERROR_STATUS_MAP.RESOURCE_NOT_UPLOADED).toBe(400);
    expect(DOMAIN_ERROR_STATUS_MAP.USER_CODE_INVALID).toBe(400);
    expect(DOMAIN_ERROR_STATUS_MAP.USER_ACCOUNT_CONFLICT).toBe(409);
    expect(DOMAIN_ERROR_STATUS_MAP.USER_MAIL_DAILY_LIMIT).toBe(429);
    expect(DOMAIN_ERRORS.USER_MAIL_DAILY_LIMIT).toEqual({
      message: '今日邮件已达到限额，请明天再试吧～',
    });
    expect(ERROR_STATUS_MAP.RESOURCE_NOT_UPLOADED).toBe(400);
    expect(ERROR_STATUS_MAP.WORK_TITLE_CONFLICT).toBe(409);
    expect(DOMAIN_ERRORS.WORK_HAS_CHAPTERS).toEqual({
      message: '该作品下仍存在章节，请先清空章节后再删除',
    });
    expect(DOMAIN_ERRORS.TAG_IN_USE).toEqual({ message: '该标签下仍关联作品，无法删除' });
    expect(PUBLIC_ERRORS).not.toHaveProperty('INTERNAL_SERVER_ERROR');
    expect(APP_ERRORS).not.toHaveProperty('INTERNAL_SERVER_ERROR');
    expect(INTERNAL_SERVER_ERROR_CODE).toBe('INTERNAL_SERVER_ERROR');
    expect(INTERNAL_SERVER_ERROR_MESSAGE).toBe('系统内部异常');
    expect(STANDARD_STATUS_TO_ERROR_CODE.get(404)).toBe('NOT_FOUND');
    expect(resolveStandardErrorMessage('NOT_FOUND')).toBe('资源不存在');
    expect(resolveStandardErrorMessage('METHOD_NOT_SUPPORTED')).toBe('不支持的请求方法');
    expect(resolveStandardErrorMessage('INTERNAL_SERVER_ERROR')).toBe('系统内部异常');
    expect(resolveStandardErrorMessage('BAD_GATEWAY')).toBe('系统内部异常');
    expect(resolveErrorStatus('UNKNOWN_ERROR_CODE')).toBe(500);

    expect(Object.keys(publicBase['~orpc'].errorMap)).toEqual(Object.keys(PUBLIC_ERRORS));
    expect(Object.keys(authBase['~orpc'].errorMap)).toEqual([
      ...Object.keys(PUBLIC_ERRORS),
      ...Object.keys(AUTH_ERRORS),
    ]);
    expect(Object.keys(adminBase['~orpc'].errorMap)).toEqual([
      ...Object.keys(PUBLIC_ERRORS),
      ...Object.keys(AUTH_ERRORS),
    ]);

    const adminMeta = getOpenAPIMeta(adminBase);
    expect(adminMeta?.spec).toBeTypeOf('function');
    expect(Object.keys(userBase['~orpc'].errorMap)).toEqual([
      ...Object.keys(PUBLIC_ERRORS),
      ...Object.keys(AUTH_ERRORS),
    ]);
    const userMeta = getOpenAPIMeta(userBase);
    expect(userMeta?.spec).toBeTypeOf('function');
  });
});
