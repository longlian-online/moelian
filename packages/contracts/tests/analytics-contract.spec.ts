import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';

import {
  AnalyticsChapterEntryActionSchema,
  AnalyticsChapterExitReasonSchema,
  AnalyticsClassificationActionSchema,
  AnalyticsContentTypeFilterSchema,
  AnalyticsDetailEntrySourceSchema,
  AnalyticsDeviceTypeSchema,
  AnalyticsEntryPageTypeSchema,
  AnalyticsListTypeSchema,
  AnalyticsReaderModeSchema,
  AnalyticsReaderSettingKeySchema,
  AnalyticsReaderSettingValueSchema,
  AnalyticsReferrerTypeSchema,
  AnalyticsSearchTriggerSchema,
  AnalyticsSettingSurfaceSchema,
  AnalyticsShareKindSchema,
  AnalyticsShareMethodSchema,
  AnalyticsShareSurfaceSchema,
  AnalyticsSourceSlotSchema,
  ChapterCompleteAnalyticsPropertiesSchema,
  ChapterExitAnalyticsPropertiesSchema,
  ChapterViewAnalyticsPropertiesSchema,
  ClassificationPromptActionPropertiesSchema,
  CUSTOM_ANALYTICS_EVENT_CODES,
  ListViewAnalyticsPropertiesSchema,
  PublicAnalyticsEventBodySchema,
  PublicCustomAnalyticsEventBodySchema,
  PublicWorkAnalyticsEventBodySchema,
  ReaderSettingChangePropertiesSchema,
  SearchSubmitAnalyticsPropertiesSchema,
  SessionStartAnalyticsPropertiesSchema,
  ShareClickAnalyticsPropertiesSchema,
  ShareCompleteAnalyticsPropertiesSchema,
  WORK_ANALYTICS_EVENT_TYPE_LIST,
  WORK_ANALYTICS_EVENT_TYPES,
  WORK_SCOPED_CUSTOM_ANALYTICS_EVENT_CODES,
  WorkCardClickAnalyticsPropertiesSchema,
  WorkDetailAnalyticsPropertiesSchema,
} from '../src/public/analytics.ts';

const EVENT_ID = '0195d10e-7b23-7a11-8f55-1234567890ab';
const VISIT_ID = '0195d10e-7b23-7a11-8f55-1234567890ac';
const VISITOR_ID = '0195d10e-7b23-7a11-8f55-1234567890ad';
const ATTEMPT_ID = '0195d10e-7b23-7a11-8f55-1234567890ae';
const SESSION_ID = '0195d10e-7b23-7a11-8f55-1234567890af';

describe('public analytics funnel contracts', () => {
  it('保持 WORK_ANALYTICS_EVENT_TYPE_LIST 仅含三类热度汇总事件，并导出全部闭合枚举', () => {
    expect(WORK_ANALYTICS_EVENT_TYPES.chapter_exit).toBe('chapter_exit');
    expect(WORK_ANALYTICS_EVENT_TYPE_LIST).toEqual([
      'work_detail_view',
      'chapter_view',
      'chapter_complete',
    ]);
    expect(WORK_SCOPED_CUSTOM_ANALYTICS_EVENT_CODES).toHaveLength(5);

    expect(AnalyticsDeviceTypeSchema.options).toEqual(['mobile', 'desktop']);
    expect(AnalyticsSourceSlotSchema.options).toHaveLength(8);
    expect(AnalyticsDetailEntrySourceSchema.options).toHaveLength(10);
    expect(AnalyticsChapterEntryActionSchema.options).toHaveLength(8);
    expect(AnalyticsReaderModeSchema.options).toHaveLength(6);
    expect(AnalyticsChapterExitReasonSchema.options).toHaveLength(6);
    expect(AnalyticsListTypeSchema.options).toHaveLength(5);
    expect(AnalyticsContentTypeFilterSchema.options).toEqual(['all', 'manga', 'novel']);
    expect(AnalyticsSearchTriggerSchema.options).toEqual(['submit', 'live', 'suggest_select']);
    expect(AnalyticsEntryPageTypeSchema.options).toHaveLength(9);
    expect(AnalyticsReferrerTypeSchema.options).toEqual([
      'direct',
      'search_engine',
      'social',
      'external',
    ]);
    expect(AnalyticsShareSurfaceSchema.options).toEqual([
      'work_detail',
      'manga_reader',
      'novel_reader',
    ]);
    expect(AnalyticsShareKindSchema.options).toEqual(['work_poster', 'novel_quote']);
    expect(AnalyticsShareMethodSchema.options).toEqual(['download', 'copy_link', 'system_share']);
    expect(AnalyticsClassificationActionSchema.options).toEqual(['impression', 'skip', 'submit']);
    expect(AnalyticsReaderSettingKeySchema.options).toHaveLength(5);
    expect(AnalyticsReaderSettingValueSchema.options).toHaveLength(16);
    expect(AnalyticsSettingSurfaceSchema.options).toHaveLength(3);
  });

  it('校验四类作品/章节阅读事件（含 chapter_exit 与顶层 visitId/visitorId）并拦截越界字段', () => {
    expect(
      PublicWorkAnalyticsEventBodySchema.parse({
        eventId: EVENT_ID,
        visitId: VISIT_ID,
        visitorId: VISITOR_ID,
        kind: 'detail',
        id: 42,
        properties: WorkDetailAnalyticsPropertiesSchema.parse({
          entrySource: 'manga_shelf',
          hasContinueProgress: false,
          publishedChapterCount: 12,
          deviceType: 'desktop',
        }),
      }),
    ).toMatchObject({ kind: 'detail', visitId: VISIT_ID, visitorId: VISITOR_ID });

    // detail 严禁携带 readingSessionId / readingAttemptId
    expect(() =>
      PublicAnalyticsEventBodySchema.parse({
        eventId: EVENT_ID,
        kind: 'detail',
        id: 42,
        readingSessionId: SESSION_ID,
      }),
    ).toThrow(ZodError);

    expect(
      PublicAnalyticsEventBodySchema.parse({
        eventId: EVENT_ID,
        visitId: VISIT_ID,
        kind: 'chapter',
        id: 101,
        readingAttemptId: ATTEMPT_ID,
        readingSessionId: SESSION_ID,
        properties: ChapterViewAnalyticsPropertiesSchema.parse({
          entryAction: 'start_btn',
          readerMode: 'manga_vertical',
          isResumed: false,
          initialProgressPct: 0,
          chapterSortOrder: 1,
          deviceType: 'mobile',
        }),
      }),
    ).toMatchObject({ kind: 'chapter', id: 101 });

    // chapter 只传一个会话 ID 应拒绝
    expect(() =>
      PublicAnalyticsEventBodySchema.parse({
        eventId: EVENT_ID,
        kind: 'chapter',
        id: 101,
        readingAttemptId: ATTEMPT_ID,
      }),
    ).toThrow(ZodError);

    expect(
      PublicAnalyticsEventBodySchema.parse({
        eventId: EVENT_ID,
        kind: 'chapter_complete',
        id: 101,
        readingAttemptId: ATTEMPT_ID,
        readingSessionId: SESSION_ID,
        properties: ChapterCompleteAnalyticsPropertiesSchema.parse({
          readerMode: 'novel_scroll',
          activeDurationMs: 18_500,
          viewedUnits: 24,
          totalUnits: 24,
          deviceType: 'desktop',
        }),
      }),
    ).toMatchObject({ kind: 'chapter_complete' });

    expect(
      PublicAnalyticsEventBodySchema.parse({
        eventId: EVENT_ID,
        visitId: VISIT_ID,
        visitorId: VISITOR_ID,
        kind: 'chapter_exit',
        id: 101,
        readingAttemptId: ATTEMPT_ID,
        readingSessionId: SESSION_ID,
        properties: ChapterExitAnalyticsPropertiesSchema.parse({
          readerMode: 'manga_double_rtl',
          maxProgressPct: 75,
          exitProgressPct: 60,
          viewedUnits: 12,
          totalUnits: 16,
          activeDurationMs: 25_000,
          completed: false,
          exitReason: 'back_detail',
        }),
      }),
    ).toMatchObject({
      kind: 'chapter_exit',
      properties: { maxProgressPct: 75, exitReason: 'back_detail' },
    });

    // maxProgressPct 超过 100 应拒绝
    expect(() =>
      ChapterExitAnalyticsPropertiesSchema.parse({
        readerMode: 'novel_scroll',
        maxProgressPct: 101,
        exitProgressPct: 100,
        viewedUnits: 10,
        totalUnits: 10,
        activeDurationMs: 5000,
        completed: true,
        exitReason: 'next_chapter',
      }),
    ).toThrow(ZodError);
  });

  it('闭合判别联合校验全部 10 类自定义事件，拒绝未登记 moelian.* 事件与多余自由字段', () => {
    expect(() =>
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: 'moelian.unregistered_event',
        properties: { flag: true },
      }),
    ).toThrow(ZodError);

    expect(() =>
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workCardClick,
        workId: 12,
        properties: {
          sourceSlot: 'manga_shelf',
          position: 2,
          deviceType: 'desktop',
          freeText: 'forbidden',
        },
      }),
    ).toThrow(ZodError);

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        visitId: VISIT_ID,
        visitorId: VISITOR_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.listView,
        properties: ListViewAnalyticsPropertiesSchema.parse({
          listType: 'classify_tag',
          deviceType: 'mobile',
          isLanding: true,
          tagId: 3,
          tagCount: 2,
          tagMatchMode: 'ALL',
          contentTypeFilter: 'manga',
        }),
      }),
    ).toMatchObject({ eventCode: 'moelian.list_view' });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workCardClick,
        workId: 15,
        properties: WorkCardClickAnalyticsPropertiesSchema.parse({
          sourceSlot: 'detail_recommend',
          position: 0,
          fromWorkId: 8,
          deviceType: 'desktop',
        }),
      }),
    ).toMatchObject({ workId: 15 });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit,
        properties: SearchSubmitAnalyticsPropertiesSchema.parse({
          keyword: '  橘味  ',
          trigger: 'live',
          tab: 'all',
          resultCount: 0,
        }),
      }),
    ).toMatchObject({
      properties: { keyword: '橘味', trigger: 'live', resultCount: 0 },
    });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.sessionStart,
        properties: SessionStartAnalyticsPropertiesSchema.parse({
          isReturningVisitor: true,
          daysSinceLastVisit: 3,
          savedProgressChapterCount: 7,
          entryPageType: 'manga_shelf',
          referrerType: 'search_engine',
          isPwaStandalone: false,
          deviceType: 'mobile',
        }),
      }),
    ).toMatchObject({ eventCode: 'moelian.session_start' });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
        workId: 15,
        properties: ShareClickAnalyticsPropertiesSchema.parse({
          workId: 15,
          surface: 'work_detail',
          deviceType: 'desktop',
        }),
      }),
    ).toMatchObject({ workId: 15 });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.shareComplete,
        workId: 15,
        chapterId: 202,
        properties: ShareCompleteAnalyticsPropertiesSchema.parse({
          shareKind: 'novel_quote',
          method: 'download',
          surface: 'novel_reader',
          deviceType: 'mobile',
        }),
      }),
    ).toMatchObject({ workId: 15, chapterId: 202 });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.classificationPromptAction,
        workId: 15,
        chapterId: 202,
        properties: ClassificationPromptActionPropertiesSchema.parse({
          scene: 'FirstChapter',
          action: 'impression',
          compact: true,
        }),
      }),
    ).toMatchObject({ eventCode: 'moelian.classification_prompt_action' });

    expect(
      PublicCustomAnalyticsEventBodySchema.parse({
        kind: 'custom',
        eventId: EVENT_ID,
        eventCode: CUSTOM_ANALYTICS_EVENT_CODES.readerSettingChange,
        properties: ReaderSettingChangePropertiesSchema.parse({
          settingKey: 'novelTheme',
          value: 'lilyOrange',
          surface: 'novel_reader',
        }),
      }),
    ).toMatchObject({ eventCode: 'moelian.reader_setting_change' });
  });
});
