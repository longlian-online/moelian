import type { AdminTagAllItem, AdminWorkDetail, AdminWorkListItem } from '@moelian/contracts/admin';

export const resolveRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.toString() : input.url;
};

export const SAMPLE_WORK_TAGS: ReadonlyArray<AdminTagAllItem> = [
  {
    id: 1,
    kind: 'Genre',
    name: '校园',
    coverUrl: null,
    workTotal: 5,
    createdAt: '2026-11-01T08:00:00.000Z',
  },
  {
    id: 2,
    kind: 'Genre',
    name: '音乐社团',
    coverUrl: null,
    workTotal: 2,
    createdAt: '2026-11-02T08:00:00.000Z',
  },
  {
    id: 10,
    kind: 'Ending',
    name: 'HE',
    coverUrl: null,
    workTotal: 4,
    createdAt: '2026-11-03T08:00:00.000Z',
  },
  {
    id: 11,
    kind: 'Ending',
    name: 'OE',
    coverUrl: null,
    workTotal: 1,
    createdAt: '2026-11-04T08:00:00.000Z',
  },
];

export const createSampleWorkDetail = (
  overrides: Partial<AdminWorkDetail> = {},
): AdminWorkDetail => ({
  id: 28,
  title: '白夜回声',
  author: '星野',
  group: '白夜汉化组',
  contentType: 'Manga',
  lengthType: 'Long',
  serialStatus: 'Serializing',
  status: 'Draft',
  description: '一段海风与乐谱的故事',
  coverId: 7,
  coverUrl: 'https://cdn.moelian.test/work-28.webp',
  tags: [
    { id: 1, name: '校园', kind: 'Genre' },
    { id: 10, name: 'HE', kind: 'Ending' },
  ],
  publishedChapterCount: 0,
  totalChapterCount: 2,
  readyDraftChapterCount: 2,
  classificationCount: 5,
  viewCount: 1_240,
  chapterViewCount: 9_995,
  publishedAt: null,
  lastChapterPublishedAt: null,
  createdAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-10T10:30:00.000Z',
  ...overrides,
});

export const createSampleWorkListItem = (
  overrides: Partial<AdminWorkListItem> = {},
): AdminWorkListItem => {
  const { coverId: _, ...rest } = createSampleWorkDetail(overrides);
  return rest;
};
