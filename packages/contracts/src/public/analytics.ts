import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  PositiveIntIdSchema,
  ReaderClassificationSceneSchema,
  TagMatchModeSchema,
} from '../common/index.ts';

const NonNegativeIntSchema = z.number().int().min(0);
const AnalyticsProgressPctSchema = z.number().int().min(0).max(100);

export const WORK_ANALYTICS_EVENT_TYPES = {
  detail: 'work_detail_view',
  chapter: 'chapter_view',
  chapter_complete: 'chapter_complete',
  chapter_exit: 'chapter_exit',
} as const;

// WorkHourlyMetric 与完读率统计仅聚合三类核心阅读事件，不纳入 chapter_exit。
export const WORK_ANALYTICS_EVENT_TYPE_LIST = [
  WORK_ANALYTICS_EVENT_TYPES.detail,
  WORK_ANALYTICS_EVENT_TYPES.chapter,
  WORK_ANALYTICS_EVENT_TYPES.chapter_complete,
] as const;

export const CUSTOM_ANALYTICS_EVENT_CODES = {
  siteStay: 'moelian.site_stay',
  sessionStart: 'moelian.session_start',
  listView: 'moelian.list_view',
  workCardClick: 'moelian.work_card_click',
  searchSubmit: 'moelian.search_submit',
  workShareClick: 'moelian.work_share_click',
  novelQuoteShareClick: 'moelian.novel_quote_share_click',
  shareComplete: 'moelian.share_complete',
  classificationPromptAction: 'moelian.classification_prompt_action',
  readerSettingChange: 'moelian.reader_setting_change',
} as const;

export const SHARE_ANALYTICS_EVENT_CODES = [
  CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
  CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
] as const;

export const WORK_SCOPED_CUSTOM_ANALYTICS_EVENT_CODES = [
  CUSTOM_ANALYTICS_EVENT_CODES.workCardClick,
  CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
  CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
  CUSTOM_ANALYTICS_EVENT_CODES.shareComplete,
  CUSTOM_ANALYTICS_EVENT_CODES.classificationPromptAction,
] as const;

export const AnalyticsDeviceTypeSchema = z.enum(['mobile', 'desktop']);
export type AnalyticsDeviceType = z.infer<typeof AnalyticsDeviceTypeSchema>;

export const AnalyticsSourceSlotSchema = z.enum([
  'manga_shelf',
  'novel_shelf',
  'classify_tag',
  'search_result',
  'search_suggest',
  'search_dropdown_popular',
  'search_page_popular',
  'detail_recommend',
]);
export type AnalyticsSourceSlot = z.infer<typeof AnalyticsSourceSlotSchema>;

export const AnalyticsDetailEntrySourceSchema = z.enum([
  ...AnalyticsSourceSlotSchema.options,
  'reader_back',
  'direct',
]);
export type AnalyticsDetailEntrySource = z.infer<typeof AnalyticsDetailEntrySourceSchema>;

export const AnalyticsChapterEntryActionSchema = z.enum([
  'start_btn',
  'continue_btn',
  'cover_click',
  'chapter_list',
  'next_chapter',
  'prev_chapter',
  'reader_catalog',
  'direct',
]);
export type AnalyticsChapterEntryAction = z.infer<typeof AnalyticsChapterEntryActionSchema>;

export const AnalyticsReaderModeSchema = z.enum([
  'manga_vertical',
  'manga_single_ltr',
  'manga_single_rtl',
  'manga_double_ltr',
  'manga_double_rtl',
  'novel_scroll',
]);
export type AnalyticsReaderMode = z.infer<typeof AnalyticsReaderModeSchema>;

export const AnalyticsChapterExitReasonSchema = z.enum([
  'next_chapter',
  'prev_chapter',
  'catalog_jump',
  'back_detail',
  'back_home',
  'page_hide',
]);
export type AnalyticsChapterExitReason = z.infer<typeof AnalyticsChapterExitReasonSchema>;

export const AnalyticsListTypeSchema = z.enum([
  'manga_shelf',
  'novel_shelf',
  'classify_index',
  'classify_tag',
  'search_home',
]);
export type AnalyticsListType = z.infer<typeof AnalyticsListTypeSchema>;

export const AnalyticsContentTypeFilterSchema = z.enum(['all', 'manga', 'novel']);
export type AnalyticsContentTypeFilter = z.infer<typeof AnalyticsContentTypeFilterSchema>;

export const AnalyticsSearchTriggerSchema = z.enum(['submit', 'live', 'suggest_select']);
export type AnalyticsSearchTrigger = z.infer<typeof AnalyticsSearchTriggerSchema>;

export const AnalyticsEntryPageTypeSchema = z.enum([
  'manga_shelf',
  'novel_shelf',
  'work_detail',
  'chapter_reader',
  'search',
  'classify',
  'contact',
  'setting',
  'other',
]);
export type AnalyticsEntryPageType = z.infer<typeof AnalyticsEntryPageTypeSchema>;

export const AnalyticsReferrerTypeSchema = z.enum([
  'direct',
  'search_engine',
  'social',
  'external',
]);
export type AnalyticsReferrerType = z.infer<typeof AnalyticsReferrerTypeSchema>;

export const AnalyticsShareSurfaceSchema = z.enum(['work_detail', 'manga_reader', 'novel_reader']);
export type AnalyticsShareSurface = z.infer<typeof AnalyticsShareSurfaceSchema>;

export const AnalyticsShareKindSchema = z.enum(['work_poster', 'novel_quote']);
export type AnalyticsShareKind = z.infer<typeof AnalyticsShareKindSchema>;

export const AnalyticsShareMethodSchema = z.enum(['download', 'copy_link', 'system_share']);
export type AnalyticsShareMethod = z.infer<typeof AnalyticsShareMethodSchema>;

export const AnalyticsClassificationActionSchema = z.enum(['impression', 'skip', 'submit']);
export type AnalyticsClassificationAction = z.infer<typeof AnalyticsClassificationActionSchema>;

export const AnalyticsReaderSettingKeySchema = z.enum([
  'pageLayout',
  'scrollDirection',
  'readingMode',
  'showEndingTags',
  'novelTheme',
]);
export type AnalyticsReaderSettingKey = z.infer<typeof AnalyticsReaderSettingKeySchema>;

export const AnalyticsReaderSettingValueSchema = z.enum([
  'single',
  'double',
  'vertical',
  'horizontal',
  'ltr',
  'rtl',
  'show',
  'hide',
  'green',
  'white',
  'night',
  'lilyOrange',
  'eyeCare',
  'sepia',
  'cherryPink',
  'elegantBlue',
]);
export type AnalyticsReaderSettingValue = z.infer<typeof AnalyticsReaderSettingValueSchema>;

export const AnalyticsSettingSurfaceSchema = z.enum([
  'setting_page',
  'manga_reader',
  'novel_reader',
]);
export type AnalyticsSettingSurface = z.infer<typeof AnalyticsSettingSurfaceSchema>;

export const WorkDetailAnalyticsPropertiesSchema = z.strictObject({
  entrySource: AnalyticsDetailEntrySourceSchema,
  fromWorkId: PositiveIntIdSchema.optional(),
  hasContinueProgress: z.boolean(),
  publishedChapterCount: NonNegativeIntSchema,
  deviceType: AnalyticsDeviceTypeSchema,
});
export type WorkDetailAnalyticsProperties = z.infer<typeof WorkDetailAnalyticsPropertiesSchema>;

export const ChapterViewAnalyticsPropertiesSchema = z.strictObject({
  entryAction: AnalyticsChapterEntryActionSchema,
  readerMode: AnalyticsReaderModeSchema,
  isResumed: z.boolean(),
  initialProgressPct: AnalyticsProgressPctSchema,
  chapterSortOrder: NonNegativeIntSchema,
  deviceType: AnalyticsDeviceTypeSchema,
});
export type ChapterViewAnalyticsProperties = z.infer<typeof ChapterViewAnalyticsPropertiesSchema>;

export const ChapterCompleteAnalyticsPropertiesSchema = z.strictObject({
  readerMode: AnalyticsReaderModeSchema,
  activeDurationMs: NonNegativeIntSchema,
  viewedUnits: NonNegativeIntSchema,
  totalUnits: NonNegativeIntSchema,
  deviceType: AnalyticsDeviceTypeSchema,
});
export type ChapterCompleteAnalyticsProperties = z.infer<
  typeof ChapterCompleteAnalyticsPropertiesSchema
>;

export const ChapterExitAnalyticsPropertiesSchema = z.strictObject({
  readerMode: AnalyticsReaderModeSchema,
  maxProgressPct: AnalyticsProgressPctSchema,
  exitProgressPct: AnalyticsProgressPctSchema,
  viewedUnits: NonNegativeIntSchema,
  totalUnits: NonNegativeIntSchema,
  activeDurationMs: NonNegativeIntSchema,
  completed: z.boolean(),
  exitReason: AnalyticsChapterExitReasonSchema,
});
export type ChapterExitAnalyticsProperties = z.infer<typeof ChapterExitAnalyticsPropertiesSchema>;

export const ListViewAnalyticsPropertiesSchema = z.strictObject({
  listType: AnalyticsListTypeSchema,
  deviceType: AnalyticsDeviceTypeSchema,
  isLanding: z.boolean(),
  tagId: PositiveIntIdSchema.optional(),
  tagCount: NonNegativeIntSchema.optional(),
  tagMatchMode: TagMatchModeSchema.optional(),
  contentTypeFilter: AnalyticsContentTypeFilterSchema.optional(),
});
export type ListViewAnalyticsProperties = z.infer<typeof ListViewAnalyticsPropertiesSchema>;

export const WorkCardClickAnalyticsPropertiesSchema = z.strictObject({
  sourceSlot: AnalyticsSourceSlotSchema,
  position: NonNegativeIntSchema,
  fromWorkId: PositiveIntIdSchema.optional(),
  deviceType: AnalyticsDeviceTypeSchema,
});
export type WorkCardClickAnalyticsProperties = z.infer<
  typeof WorkCardClickAnalyticsPropertiesSchema
>;

export const SearchSubmitAnalyticsPropertiesSchema = z.strictObject({
  keyword: z.string().trim().min(1).max(100),
  trigger: AnalyticsSearchTriggerSchema.optional(),
  tab: AnalyticsContentTypeFilterSchema.optional(),
  resultCount: NonNegativeIntSchema.optional(),
  selectedWorkId: PositiveIntIdSchema.optional(),
});
export type SearchSubmitAnalyticsProperties = z.infer<typeof SearchSubmitAnalyticsPropertiesSchema>;

export const SessionStartAnalyticsPropertiesSchema = z.strictObject({
  isReturningVisitor: z.boolean(),
  daysSinceLastVisit: NonNegativeIntSchema.nullable(),
  savedProgressChapterCount: NonNegativeIntSchema,
  entryPageType: AnalyticsEntryPageTypeSchema,
  referrerType: AnalyticsReferrerTypeSchema,
  isPwaStandalone: z.boolean(),
  deviceType: AnalyticsDeviceTypeSchema,
});
export type SessionStartAnalyticsProperties = z.infer<typeof SessionStartAnalyticsPropertiesSchema>;

export const ShareClickAnalyticsPropertiesSchema = z.strictObject({
  workId: PositiveIntIdSchema.optional(),
  chapterId: PositiveIntIdSchema.optional(),
  surface: AnalyticsShareSurfaceSchema.optional(),
  deviceType: AnalyticsDeviceTypeSchema.optional(),
});
export type ShareClickAnalyticsProperties = z.infer<typeof ShareClickAnalyticsPropertiesSchema>;

export const ShareCompleteAnalyticsPropertiesSchema = z.strictObject({
  shareKind: AnalyticsShareKindSchema,
  method: AnalyticsShareMethodSchema,
  surface: AnalyticsShareSurfaceSchema,
  deviceType: AnalyticsDeviceTypeSchema,
});
export type ShareCompleteAnalyticsProperties = z.infer<
  typeof ShareCompleteAnalyticsPropertiesSchema
>;

export const ClassificationPromptActionPropertiesSchema = z.strictObject({
  scene: ReaderClassificationSceneSchema,
  action: AnalyticsClassificationActionSchema,
  compact: z.boolean(),
});
export type ClassificationPromptActionProperties = z.infer<
  typeof ClassificationPromptActionPropertiesSchema
>;

export const ReaderSettingChangePropertiesSchema = z.strictObject({
  settingKey: AnalyticsReaderSettingKeySchema,
  value: AnalyticsReaderSettingValueSchema,
  surface: AnalyticsSettingSurfaceSchema,
});
export type ReaderSettingChangeProperties = z.infer<typeof ReaderSettingChangePropertiesSchema>;

const AnalyticsEventContextFields = {
  eventId: z.uuid(),
  visitId: z.uuid().optional(),
  visitorId: z.uuid().optional(),
};

const PublicWorkDetailEventBodySchema = z.strictObject({
  ...AnalyticsEventContextFields,
  kind: z.literal('detail'),
  id: PositiveIntIdSchema,
  properties: WorkDetailAnalyticsPropertiesSchema.optional(),
});

const PublicChapterViewEventBodySchema = z
  .strictObject({
    ...AnalyticsEventContextFields,
    kind: z.literal('chapter'),
    id: PositiveIntIdSchema,
    readingAttemptId: z.uuid().optional(),
    readingSessionId: z.uuid().optional(),
    properties: ChapterViewAnalyticsPropertiesSchema.optional(),
  })
  .refine(
    ({ readingAttemptId, readingSessionId }) =>
      Boolean(readingAttemptId) === Boolean(readingSessionId),
    '章节浏览的阅读尝试与会话 ID 必须同时提供',
  );

const PublicChapterCompleteEventBodySchema = z.strictObject({
  ...AnalyticsEventContextFields,
  kind: z.literal('chapter_complete'),
  id: PositiveIntIdSchema,
  readingAttemptId: z.uuid(),
  readingSessionId: z.uuid(),
  properties: ChapterCompleteAnalyticsPropertiesSchema.optional(),
});

const PublicChapterExitEventBodySchema = z.strictObject({
  ...AnalyticsEventContextFields,
  kind: z.literal('chapter_exit'),
  id: PositiveIntIdSchema,
  readingAttemptId: z.uuid(),
  readingSessionId: z.uuid(),
  properties: ChapterExitAnalyticsPropertiesSchema,
});

export const PublicWorkAnalyticsEventBodySchema = z.union([
  PublicWorkDetailEventBodySchema,
  PublicChapterViewEventBodySchema,
  PublicChapterCompleteEventBodySchema,
  PublicChapterExitEventBodySchema,
]);
export type PublicWorkAnalyticsEventBody = z.infer<typeof PublicWorkAnalyticsEventBodySchema>;

const CustomEventBaseFields = {
  ...AnalyticsEventContextFields,
  kind: z.literal('custom'),
};

export const PublicCustomAnalyticsEventBodySchema = z.discriminatedUnion('eventCode', [
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.siteStay),
    properties: z.strictObject({
      siteVisitId: z.uuid(),
      durationMs: z.number().int().positive(),
    }),
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.sessionStart),
    properties: SessionStartAnalyticsPropertiesSchema,
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.listView),
    properties: ListViewAnalyticsPropertiesSchema,
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.workCardClick),
    workId: PositiveIntIdSchema,
    properties: WorkCardClickAnalyticsPropertiesSchema,
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit),
    properties: SearchSubmitAnalyticsPropertiesSchema,
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.workShareClick),
    workId: PositiveIntIdSchema.optional(),
    chapterId: PositiveIntIdSchema.optional(),
    properties: ShareClickAnalyticsPropertiesSchema.optional(),
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick),
    workId: PositiveIntIdSchema.optional(),
    chapterId: PositiveIntIdSchema.optional(),
    properties: ShareClickAnalyticsPropertiesSchema.optional(),
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.shareComplete),
    workId: PositiveIntIdSchema,
    chapterId: PositiveIntIdSchema.optional(),
    properties: ShareCompleteAnalyticsPropertiesSchema,
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.classificationPromptAction),
    workId: PositiveIntIdSchema,
    chapterId: PositiveIntIdSchema,
    properties: ClassificationPromptActionPropertiesSchema,
  }),
  z.strictObject({
    ...CustomEventBaseFields,
    eventCode: z.literal(CUSTOM_ANALYTICS_EVENT_CODES.readerSettingChange),
    properties: ReaderSettingChangePropertiesSchema,
  }),
]);
export type PublicCustomAnalyticsEventBody = z.infer<typeof PublicCustomAnalyticsEventBodySchema>;

export const PublicAnalyticsEventBodySchema = z.union([
  PublicWorkAnalyticsEventBodySchema,
  PublicCustomAnalyticsEventBodySchema,
]);
export type PublicAnalyticsEventBody = z.infer<typeof PublicAnalyticsEventBodySchema>;

const record = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/public/analytics/events',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '上报匿名阅读与站内行为埋点事件',
      tags: ['Public / Analytics'],
    }),
    bodyLimit({ maxBytes: 64 * 1024 }),
  )
  .input(
    z.object({
      body: PublicAnalyticsEventBodySchema,
    }),
  )
  .output(z.void());

export const publicAnalyticsContract = {
  record,
};
