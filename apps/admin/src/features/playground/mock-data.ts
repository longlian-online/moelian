import type { LightboxImageItem } from '@/components/Lightbox';
import { formatSiteDate, formatSiteDateTime } from '@moelian/contracts/common';

export type MockPublishStatus = 'Published' | 'Draft';
type MockContentType = 'Manga' | 'Novel';
export type MockUploadCapsuleMode = 'idle' | 'running' | 'ready';

export interface MockWorkItem {
  readonly id: number;
  readonly title: string;
  readonly author: string;
  readonly translator: string;
  readonly contentType: MockContentType;
  readonly lengthLabel: string;
  readonly serialLabel: string;
  readonly status: MockPublishStatus;
  readonly coverUrl: string;
  readonly publishedChapters: number;
  readonly totalChapters: number;
  readonly totalReads: number;
  readonly readerVotes: number;
  readonly tags: ReadonlyArray<string>;
  readonly lastPublishedAt: string;
}

export interface MockChapterItem {
  readonly id: number;
  readonly sortOrder: number;
  readonly title: string;
  readonly pageCount: number;
  readonly readCount: number;
  readonly completionRate: number;
  readonly status: MockPublishStatus;
  readonly publishedAt: string;
}

export interface MockTrendPoint {
  readonly date: string;
  readonly shortDate: string;
  readonly reads: number;
  readonly completes: number;
}

export interface MockUploadTaskItem {
  readonly id: string;
  readonly workTitle: string;
  readonly chapterTitle: string;
  readonly pageCount: number;
  readonly progress: number;
  readonly status: 'running' | 'ready' | 'published';
}

export interface MockFeedbackItem {
  readonly id: number;
  readonly content: string;
  readonly contact: string | null;
  readonly createdAt: string;
}

export interface MockTokenSwatch {
  readonly name: string;
  readonly label: string;
  readonly cssVar: string;
  readonly darkText?: boolean;
}

const encodeSvgDataUri = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const createBookCoverSvg = (
  title: string,
  subtitle: string,
  bgTop: string,
  bgBottom: string,
  accent: string,
): string =>
  encodeSvgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="278" height="400" viewBox="0 0 278 400">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bgTop}" />
          <stop offset="100%" stop-color="${bgBottom}" />
        </linearGradient>
      </defs>
      <rect width="278" height="400" fill="url(#g)" />
      <rect x="16" y="0" width="1" height="400" fill="${accent}" opacity="0.22" />
      <circle cx="218" cy="96" r="68" fill="${accent}" opacity="0.16" />
      <circle cx="72" cy="316" r="88" fill="${accent}" opacity="0.12" />
      <rect x="28" y="66" width="46" height="3" rx="1.5" fill="${accent}" opacity="0.65" />
      <text x="28" y="192" font-family="system-ui, -apple-system, sans-serif" font-size="28" font-weight="600" fill="#3a2d28">${title}</text>
      <text x="28" y="226" font-family="system-ui, -apple-system, sans-serif" font-size="13" fill="#6d5c54">${subtitle}</text>
      <text x="28" y="366" font-family="system-ui, -apple-system, sans-serif" font-size="11" letter-spacing="2" fill="${accent}">MOELIAN EDITION</text>
    </svg>`,
  );

const createMangaPageSvg = (pageNumber: number, caption: string, tone: string): string =>
  encodeSvgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1140" viewBox="0 0 800 1140">
      <rect width="800" height="1140" fill="#fbf8f5" />
      <rect x="44" y="44" width="712" height="1052" fill="#ffffff" stroke="#d9cdc4" stroke-width="2" />
      <rect x="76" y="84" width="648" height="340" rx="8" fill="${tone}" opacity="0.24" stroke="#8a6c67" stroke-width="1.5" />
      <rect x="76" y="452" width="308" height="320" rx="8" fill="#f5ebe6" stroke="#8a6c67" stroke-width="1.5" />
      <rect x="416" y="452" width="308" height="320" rx="8" fill="#eee5df" stroke="#8a6c67" stroke-width="1.5" />
      <rect x="76" y="800" width="648" height="248" rx="8" fill="${tone}" opacity="0.16" stroke="#8a6c67" stroke-width="1.5" />
      <text x="400" y="246" text-anchor="middle" font-family="system-ui, sans-serif" font-size="34" font-weight="600" fill="#463732">第 ${pageNumber} 页 · 漫画核验样张</text>
      <text x="400" y="294" text-anchor="middle" font-family="system-ui, sans-serif" font-size="20" fill="#77635a">${caption}</text>
      <text x="400" y="936" text-anchor="middle" font-family="system-ui, sans-serif" font-size="18" fill="#8d726b">800 × 1140 · 支持缩放与 90° 旋转无裁切</text>
    </svg>`,
  );

// 合法 data URI 头但像素载荷损坏，离线触发 onError 回退且零网络请求报错
const BROKEN_DATA_IMAGE_URI = 'data:image/png;base64,AA==';

export const MOCK_WORKS: ReadonlyArray<MockWorkItem> = [
  {
    id: 1024,
    title: '白夜回声',
    author: '桐生汐',
    translator: '莲华汉化组',
    contentType: 'Manga',
    lengthLabel: '长篇',
    serialLabel: '连载中',
    status: 'Published',
    coverUrl: createBookCoverSvg(
      '白夜回声',
      '桐生汐 · 莲华汉化组',
      '#f6e7e2',
      '#e8cfc8',
      '#996866',
    ),
    publishedChapters: 12,
    totalChapters: 14,
    totalReads: 18_420,
    readerVotes: 64,
    tags: ['校园', '细水长流', 'HE'],
    lastPublishedAt: formatSiteDate('2026-12-04T14:20:00Z'),
  },
  {
    id: 1019,
    title: '玻璃庭院的来信',
    author: '浅野葵',
    translator: '白露译制',
    contentType: 'Novel',
    lengthLabel: '中篇',
    serialLabel: '已完结',
    status: 'Published',
    coverUrl: createBookCoverSvg('玻璃庭院', '浅野葵 · 中篇完结', '#eef2ec', '#d9e3d7', '#587a68'),
    publishedChapters: 9,
    totalChapters: 9,
    totalReads: 12_890,
    readerVotes: 41,
    tags: ['书信体', '治愈', 'HE'],
    lastPublishedAt: formatSiteDate('2026-12-02T09:10:00Z'),
  },
  {
    id: 1031,
    title: '雨季列车停靠站',
    author: '星野琉璃',
    translator: '夜灯社',
    contentType: 'Manga',
    lengthLabel: '长篇',
    serialLabel: '连载中',
    status: 'Draft',
    coverUrl: createBookCoverSvg(
      '雨季列车',
      '星野琉璃 · 草稿筹备',
      '#f4eee6',
      '#e3d5c5',
      '#a67b5b',
    ),
    publishedChapters: 0,
    totalChapters: 3,
    totalReads: 0,
    readerVotes: 12,
    tags: ['都市', '久别重逢'],
    lastPublishedAt: '尚未发布',
  },
  {
    id: 1012,
    title: '初雪与旧书签',
    author: '南风绘梨',
    translator: '站内自译',
    contentType: 'Novel',
    lengthLabel: '短篇',
    serialLabel: '已完结',
    status: 'Published',
    coverUrl: createBookCoverSvg(
      '初雪书签',
      '南风绘梨 · 短篇合集',
      '#f0ecf4',
      '#ded7e8',
      '#77688a',
    ),
    publishedChapters: 4,
    totalChapters: 4,
    totalReads: 9_630,
    readerVotes: 29,
    tags: ['日常', '冬日', 'HE'],
    lastPublishedAt: formatSiteDate('2026-11-28T11:45:00Z'),
  },
  {
    id: 1035,
    title: '黄昏灯塔手记（断链封面样例）',
    author: '木下晴',
    translator: '海风工作坊',
    contentType: 'Manga',
    lengthLabel: '中篇',
    serialLabel: '连载中',
    status: 'Draft',
    coverUrl: BROKEN_DATA_IMAGE_URI,
    publishedChapters: 1,
    totalChapters: 3,
    totalReads: 1_240,
    readerVotes: 7,
    tags: ['海岛', '慢热'],
    lastPublishedAt: formatSiteDate('2026-12-01T06:00:00Z'),
  },
];

export const INITIAL_STUDIO_CHAPTERS: ReadonlyArray<MockChapterItem> = [
  {
    id: 5012,
    sortOrder: 12,
    title: '第 12 话 · 晚自习后的走廊',
    pageCount: 28,
    readCount: 1_840,
    completionRate: 88,
    status: 'Draft',
    publishedAt: formatSiteDateTime('2026-12-05T04:15:00Z', 'minute'),
  },
  {
    id: 5011,
    sortOrder: 11,
    title: '第 11 话 · 伞下的半步距离',
    pageCount: 26,
    readCount: 2_310,
    completionRate: 91,
    status: 'Published',
    publishedAt: formatSiteDateTime('2026-12-03T12:30:00Z', 'minute'),
  },
  {
    id: 5010,
    sortOrder: 10,
    title: '第 10 话 · 借书卡背面的名字',
    pageCount: 24,
    readCount: 2_690,
    completionRate: 93,
    status: 'Published',
    publishedAt: formatSiteDateTime('2026-11-30T13:05:00Z', 'minute'),
  },
  {
    id: 5009,
    sortOrder: 9,
    title: '第 9 话 · 文化祭前夜',
    pageCount: 30,
    readCount: 2_980,
    completionRate: 89,
    status: 'Published',
    publishedAt: formatSiteDateTime('2026-11-26T11:20:00Z', 'minute'),
  },
  {
    id: 5008,
    sortOrder: 8,
    title: '第 8 话 · 失约的咖啡馆',
    pageCount: 22,
    readCount: 3_120,
    completionRate: 92,
    status: 'Published',
    publishedAt: formatSiteDateTime('2026-11-21T10:15:00Z', 'minute'),
  },
  {
    id: 5007,
    sortOrder: 7,
    title: '第 7 话 · 天台与薄荷糖',
    pageCount: 25,
    readCount: 3_480,
    completionRate: 94,
    status: 'Published',
    publishedAt: formatSiteDateTime('2026-11-16T09:40:00Z', 'minute'),
  },
];

export const MOCK_MANGA_PAGES: ReadonlyArray<LightboxImageItem> = [
  {
    id: 'page-01',
    src: createMangaPageSvg(1, '傍晚放学后的音乐教室窗边', '#c68d85'),
    alt: '第 12 话 · 第 1 页',
    title: '001.webp',
    subtitle: '第 12 话 · 晚自习后的走廊（800 × 1140）',
  },
  {
    id: 'page-02',
    src: createMangaPageSvg(2, '走廊尽头缓缓亮起的暖色壁灯', '#996866'),
    alt: '第 12 话 · 第 2 页',
    title: '002.webp',
    subtitle: '第 12 话 · 晚自习后的走廊（800 × 1140）',
  },
  {
    id: 'page-03',
    src: createMangaPageSvg(3, '递过温热罐装红茶的近景分镜', '#8da393'),
    alt: '第 12 话 · 第 3 页',
    title: '003.webp',
    subtitle: '第 12 话 · 晚自习后的走廊（800 × 1140）',
  },
  {
    id: 'page-04',
    src: createMangaPageSvg(4, '雨声渐歇时的双人背影跨页', '#b99c72'),
    alt: '第 12 话 · 第 4 页',
    title: '004.webp',
    subtitle: '第 12 话 · 晚自习后的走廊（800 × 1140）',
  },
  {
    id: 'page-05',
    src: createMangaPageSvg(5, '书包挂件轻轻晃动的尾页留白', '#8c83a3'),
    alt: '第 12 话 · 第 5 页',
    title: '005.webp',
    subtitle: '第 12 话 · 晚自习后的走廊（800 × 1140）',
  },
  {
    id: 'page-06',
    src: createMangaPageSvg(6, '下话预告与作者后记栏', '#c68d85'),
    alt: '第 12 话 · 第 6 页',
    title: '006.webp',
    subtitle: '第 12 话 · 晚自习后的走廊（800 × 1140）',
  },
];

const TREND_RAW: ReadonlyArray<{
  readonly iso: string;
  readonly reads: number;
  readonly completes: number;
}> = [
  { iso: '2026-11-22T08:00:00Z', reads: 1_240, completes: 860 },
  { iso: '2026-11-23T08:00:00Z', reads: 1_410, completes: 970 },
  { iso: '2026-11-24T08:00:00Z', reads: 1_320, completes: 910 },
  { iso: '2026-11-25T08:00:00Z', reads: 1_580, completes: 1_120 },
  { iso: '2026-11-26T08:00:00Z', reads: 1_890, completes: 1_360 },
  { iso: '2026-11-27T08:00:00Z', reads: 1_760, completes: 1_245 },
  { iso: '2026-11-28T08:00:00Z', reads: 2_120, completes: 1_540 },
  { iso: '2026-11-29T08:00:00Z', reads: 2_290, completes: 1_690 },
  { iso: '2026-11-30T08:00:00Z', reads: 2_040, completes: 1_490 },
  { iso: '2026-12-01T08:00:00Z', reads: 2_190, completes: 1_610 },
  { iso: '2026-12-02T08:00:00Z', reads: 2_410, completes: 1_785 },
  { iso: '2026-12-03T08:00:00Z', reads: 2_680, completes: 2_010 },
  { iso: '2026-12-04T08:00:00Z', reads: 2_540, completes: 1_920 },
  { iso: '2026-12-05T08:00:00Z', reads: 2_860, completes: 2_180 },
];

export const MOCK_TREND_SERIES: ReadonlyArray<MockTrendPoint> = TREND_RAW.map((point) => {
  const date = formatSiteDate(point.iso);
  return {
    date,
    shortDate: date.slice(5),
    reads: point.reads,
    completes: point.completes,
  };
});

export const INITIAL_UPLOAD_TASKS: ReadonlyArray<MockUploadTaskItem> = [
  {
    id: 'task-1',
    workTitle: '白夜回声',
    chapterTitle: '第 13 话 · 玻璃窗上的水雾',
    pageCount: 28,
    progress: 68,
    status: 'running',
  },
  {
    id: 'task-2',
    workTitle: '白夜回声',
    chapterTitle: '第 12 话 · 晚自习后的走廊',
    pageCount: 26,
    progress: 100,
    status: 'ready',
  },
  {
    id: 'task-3',
    workTitle: '玻璃庭院的来信',
    chapterTitle: '番外 · 十月的桂花糖',
    pageCount: 18,
    progress: 100,
    status: 'ready',
  },
];

export const MOCK_FEEDBACK_LETTERS: ReadonlyArray<MockFeedbackItem> = [
  {
    id: 301,
    content:
      '《白夜回声》第 11 话的嵌字和留白好舒服，半夜在被窝里一口气重温了三遍！谢谢汉化组和站务的整理。',
    contact: 'reader.momo@example.test',
    createdAt: formatSiteDateTime('2026-12-05T02:18:00Z', 'minute'),
  },
  {
    id: 302,
    content:
      '希望后面可以给《玻璃庭院的来信》补一个「书信体」标签，最近很喜欢这种细腻慢热的短中篇。',
    contact: null,
    createdAt: formatSiteDateTime('2026-12-04T15:42:00Z', 'minute'),
  },
  {
    id: 303,
    content: '手机端看条漫切章很顺滑，如果连载更新可以在首页更明显一点就更棒啦。',
    contact: '@yuri_diary',
    createdAt: formatSiteDateTime('2026-12-04T09:05:00Z', 'minute'),
  },
];

export const MOCK_TOKEN_SWATCHES: ReadonlyArray<MockTokenSwatch> = [
  { name: '--background', label: '浅暖画布', cssVar: 'var(--background)', darkText: true },
  { name: '--surface', label: '纯净卡片', cssVar: 'var(--surface)', darkText: true },
  {
    name: '--surface-secondary',
    label: '次级暖表面',
    cssVar: 'var(--surface-secondary)',
    darkText: true,
  },
  { name: '--border', label: '暖灰描边', cssVar: 'var(--border)', darkText: true },
  { name: '--foreground', label: '暖深墨主字', cssVar: 'var(--foreground)' },
  { name: '--muted', label: '温和次要字', cssVar: 'var(--muted)' },
  { name: '--accent', label: '主站玫瑰棕 #996866', cssVar: 'var(--accent)' },
  { name: '--chart-2', label: '暖珊瑚辅色 #c68d85', cssVar: 'var(--chart-2)' },
  { name: '--success', label: '温和森绿', cssVar: 'var(--success)' },
  { name: '--warning', label: '暖琥珀', cssVar: 'var(--warning)', darkText: true },
  { name: '--danger', label: '克制朱红', cssVar: 'var(--danger)' },
];
