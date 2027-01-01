import { randomUUID } from 'node:crypto';

import bcrypt from 'bcrypt';

import type { NovelIndexBlock } from '@moelian/contracts/common';
import {
  buildWorkSearchCompactFields,
  DAY_MS,
  formatSiteDate,
  SITE_TIME_ZONE,
  siteDayStart,
} from '@moelian/contracts/common';
import {
  CUSTOM_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient, JsonValue } from '@moelian/db';
import {
  AccountStatus,
  ContentType,
  countRows,
  joinSql,
  LengthType,
  pgDateParam,
  pgIdent,
  PublishStatus,
  ReaderClassificationScene,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/db';

import { DEV_SEED_ACCOUNTS } from './accounts.mts';
import type { SeedAssetFile } from './assets.mts';
import {
  createAvatarAsset,
  createCoverAsset,
  createMangaChapterAsset,
  createNovelChapterAsset,
  writeSeedAssets,
} from './assets.mts';

const DEFAULT_BCRYPT_ROUNDS = 10;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const SEED_TREND_DAYS = 30;
const TX_TIMEOUT_MS = 20_000;

const HOT_KEYWORDS = [
  '治愈',
  '治愈',
  '治愈',
  '校园',
  '校园',
  '校园',
  '日常',
  '日常',
  '茶话会',
  '茶话会',
  '图书馆',
  '青梅竹马',
  '年下',
  '古风',
  '奇幻',
  '悬疑',
  '微虐',
  '轻喜剧',
  '美食',
  '雨夜',
] as const;

export const TRUNCATE_TABLES = [
  'AnalyticsEvent',
  'AnalyticsWorkMetric',
  'AnalyticsKeywordMetric',
  'WorkHourlyMetric',
  'RecommendationHourlyMetric',
  'RecommendationExclusion',
  'ReaderClassificationSubmissionTag',
  'ReaderClassificationSubmission',
  'Feedback',
  'Chapter',
  'WorkTag',
  'UserReadingHistory',
  'UserShelfItem',
  'Work',
  'Tag',
  'AppConfig',
  'UserSession',
  'User',
  'AdminRefreshSession',
  'Admin',
  'MangaResourceMeta',
  'Resource',
] as const;

export interface SeedDevDatabaseOptions {
  mode?: 'if-empty' | 'reset';
  storageDir?: string;
  bcryptRounds?: number;
  now?: Date;
}

export interface SeedDevDatabaseResult {
  status: 'seeded' | 'skipped';
  accounts: typeof DEV_SEED_ACCOUNTS;
  counts?: {
    admins: number;
    tags: number;
    works: number;
    chapters: number;
    feedbacks: number;
    classifications: number;
    analyticsEvents: number;
  };
}

interface SeedWorkSpec {
  slug: string;
  title: string;
  contentType: ContentType;
  author: string;
  group?: string;
  description: string;
  serialStatus: SerialStatus;
  lengthType: LengthType;
  status: PublishStatus;
  hasCover: boolean;
  coverKey?: string;
  publishedChapters: number;
  draftChapters: number;
  createdDaysAgo: number;
  endingTag?: 'HE' | 'BE' | 'OE';
  genreTags: Array<string>;
  trafficTier: 'flagship' | 'high' | 'medium' | 'low' | 'none';
}

interface PendingChapterRecord {
  workIndex: number;
  title: string;
  sortOrder: number;
  pageCount: number | null;
  wordCount: number | null;
  productKey: string;
  status: PublishStatus;
  publishedAt: Date | null;
  uploaderIndex: number;
}

interface SeedAdminSpec {
  username: string;
  nickname: string;
  status: AccountStatus;
  useAdminPassword: boolean;
  avatarKey?: string;
}

const ADMIN_SPECS: Array<SeedAdminSpec> = [
  {
    username: DEV_SEED_ACCOUNTS.admin.username,
    nickname: DEV_SEED_ACCOUNTS.admin.nickname,
    status: AccountStatus.Active,
    useAdminPassword: true,
    avatarKey: 'Avatar/seed-admin.png',
  },
  {
    username: DEV_SEED_ACCOUNTS.editor.username,
    nickname: DEV_SEED_ACCOUNTS.editor.nickname,
    status: AccountStatus.Active,
    useAdminPassword: false,
  },
  {
    username: 'proofreader',
    nickname: '林雾 · 校对',
    status: AccountStatus.Active,
    useAdminPassword: false,
    avatarKey: 'Avatar/seed-proofreader.png',
  },
  {
    username: 'typesetter',
    nickname: '周南 · 排版',
    status: AccountStatus.Active,
    useAdminPassword: false,
  },
  {
    username: 'scanner',
    nickname: '沈禾 · 图源',
    status: AccountStatus.Active,
    useAdminPassword: false,
  },
  {
    username: 'former',
    nickname: '旧任值班',
    status: AccountStatus.Disabled,
    useAdminPassword: false,
  },
];

const ENDING_TAGS = ['HE', 'BE', 'OE'] as const;
const GENRE_TAGS = [
  '治愈',
  '日常',
  '校园',
  '职场',
  '奇幻',
  '悬疑',
  '青梅竹马',
  '年下',
  '古风',
  '科幻',
  '轻喜剧',
  '微虐',
  '公路片',
  '群像',
  '美食',
  '音乐',
  '季节物语',
  '异世界',
  '架空历史',
  '暗恋',
  '慢热',
  '推理',
  '合租',
] as const;

const TAG_COVER_COUNT = 6;

const WORK_SPECS: Array<SeedWorkSpec> = [
  {
    slug: 'seed-manga',
    title: '晴空下的图书馆',
    contentType: ContentType.Manga,
    author: '林雾',
    group: '白箱制作组',
    description: '放学后的旧校舍图书馆里，两位整理借阅卡的少女在书签之间交换秘密的温柔日常。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    coverKey: 'Cover/seed-work-manga-cover.png',
    publishedChapters: 22,
    draftChapters: 2,
    createdDaysAgo: 42,
    endingTag: 'HE',
    genreTags: ['校园', '日常', '治愈', '慢热'],
    trafficTier: 'flagship',
  },
  {
    slug: 'seed-novel',
    title: '冬日茶话会',
    contentType: ContentType.Novel,
    author: '周南',
    description: '初雪降临前的十二月午后，在阁楼书房里围炉煮茶、重读旧笔记的治愈中篇故事。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    coverKey: 'Cover/seed-work-novel-cover.png',
    publishedChapters: 24,
    draftChapters: 0,
    createdDaysAgo: 48,
    endingTag: 'HE',
    genreTags: ['日常', '治愈', '季节物语', '美食'],
    trafficTier: 'flagship',
  },
  {
    slug: 'work-03',
    title: '关于我在暴雨夜误入旧书店却意外接手跨世纪手抄本整理工作的那些日子',
    contentType: ContentType.Novel,
    author: '江篱',
    group: '长夜译制组',
    description: '用于验证超长标题截断与悬浮提示的长篇连载样本，围绕一册残缺手抄本展开的双线叙事。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Long,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 3,
    draftChapters: 1,
    createdDaysAgo: 35,
    endingTag: 'OE',
    genreTags: ['悬疑', '奇幻', '慢热', '推理'],
    trafficTier: 'high',
  },
  {
    slug: 'work-04',
    title: '无封面的手记',
    contentType: ContentType.Novel,
    author: '许砚',
    description: '',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: false,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 31,
    endingTag: 'BE',
    genreTags: ['微虐', '暗恋'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-05',
    title: '向日葵与旧电车',
    contentType: ContentType.Manga,
    author: '南风',
    group: '白箱制作组',
    description: '盛夏海滨支线电车上偶遇的两位摄影社成员，用胶片记录最后一班夕阳车次。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 3,
    draftChapters: 0,
    createdDaysAgo: 34,
    endingTag: 'HE',
    genreTags: ['校园', '治愈', '公路片', '季节物语'],
    trafficTier: 'high',
  },
  {
    slug: 'work-06',
    title: '茶室里的第六张唱片',
    contentType: ContentType.Manga,
    author: '苏叶',
    group: '拾光汉化组',
    description: '老城区黑胶咖啡馆里，每周五傍晚准时出现并点同一张冷门爵士唱片的常客。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 1,
    createdDaysAgo: 29,
    endingTag: 'HE',
    genreTags: ['职场', '音乐', '治愈', '日常'],
    trafficTier: 'high',
  },
  {
    slug: 'work-07',
    title: '星轨邮差',
    contentType: ContentType.Novel,
    author: '白露',
    description: '在轨道空间站与行星殖民地之间投递手写信件的见习邮差，收集跨越光年的回音。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Long,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 1,
    createdDaysAgo: 28,
    endingTag: 'OE',
    genreTags: ['科幻', '公路片', '治愈', '群像'],
    trafficTier: 'high',
  },
  {
    slug: 'work-08',
    title: '阁楼合租公约',
    contentType: ContentType.Manga,
    author: '青橘',
    group: '柠檬汽水组',
    description: '作息完全相反的插画师与夜班面包师签下一份十条合租公约后的日常轻喜剧。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 26,
    endingTag: 'HE',
    genreTags: ['合租', '日常', '轻喜剧', '美食'],
    trafficTier: 'high',
  },
  {
    slug: 'work-09',
    title: '青石巷灯火记',
    contentType: ContentType.Novel,
    author: '顾辞',
    group: '清溪文社',
    description: '江南旧城修复古画的年轻装裱师，在梅雨季结识了总来借伞的古籍整理员。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 25,
    endingTag: 'HE',
    genreTags: ['古风', '慢热', '治愈', '日常'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-10',
    title: '午夜烘焙实验室',
    contentType: ContentType.Manga,
    author: '柚子盐',
    group: '拾光汉化组',
    description: '每当写稿卡壳就烤一炉黄油可颂的漫画编辑，与楼下总闻香而来的设计师邻居。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 1,
    createdDaysAgo: 24,
    endingTag: 'HE',
    genreTags: ['美食', '职场', '日常', '轻喜剧'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-11',
    title: '玻璃温室的植物图鉴',
    contentType: ContentType.Manga,
    author: '叶疏',
    description: '大学植物园废弃温室里，两人协力补绘一本遗失半世纪的濒危蕨类手绘图鉴。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 23,
    endingTag: 'HE',
    genreTags: ['校园', '治愈', '慢热'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-12',
    title: '雾港钟楼谜案',
    contentType: ContentType.Novel,
    author: '陆离',
    group: '长夜译制组',
    description: '海雾弥漫的港口小镇钟楼停摆三日，报社见习记者与女侦探联手追查尘封旧案。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 22,
    endingTag: 'OE',
    genreTags: ['悬疑', '推理', '架空历史'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-13',
    title: '夏末蝉鸣与二楼教室',
    contentType: ContentType.Manga,
    author: '林雾',
    group: '白箱制作组',
    description: '补习班散场后的二楼空教室，粉笔灰与橘子汽水里未曾说出口的青春暗恋。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 21,
    endingTag: 'HE',
    genreTags: ['校园', '青梅竹马', '暗恋', '季节物语'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-14',
    title: '云端天文台的守夜人',
    contentType: ContentType.Novel,
    author: '季风',
    description: '海拔三千米的山顶观测站里，值守冬季流星雨季的两位天文学研究生。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 20,
    endingTag: 'HE',
    genreTags: ['治愈', '慢热', '季节物语'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-15',
    title: '加班后的二十四小时书店',
    contentType: ContentType.Manga,
    author: '阿茶',
    group: '柠檬汽水组',
    description: '城市写字楼地下的通宵书店，成为两位同行业职场人卸下防备的秘密避风港。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 19,
    endingTag: 'HE',
    genreTags: ['职场', '日常', '治愈', '年下'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-16',
    title: '银杏落尽前请回信',
    contentType: ContentType.Novel,
    author: '温言',
    description: '跨越十年的笔友在秋日银杏大道重逢，旧信笺里夹着彼此错过又重拾的时光。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 18,
    endingTag: 'BE',
    genreTags: ['微虐', '慢热', '青梅竹马'],
    trafficTier: 'medium',
  },
  {
    slug: 'work-17',
    title: '异界花店营业中',
    contentType: ContentType.Manga,
    author: '森野',
    group: '拾光汉化组',
    description: '魔法学院后街专卖冷门魔药花卉的小店，店主与总来买错花束的骑士学徒。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Long,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 17,
    endingTag: 'HE',
    genreTags: ['异世界', '奇幻', '轻喜剧', '日常'],
    trafficTier: 'low',
  },
  {
    slug: 'work-18',
    title: '弦乐四重奏的休止符',
    contentType: ContentType.Novel,
    author: '程澄',
    description: '音乐学院室内乐社团备战秋季公演期间，大提琴首席与中提琴替补之间的磨合。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 16,
    endingTag: 'HE',
    genreTags: ['音乐', '校园', '群像'],
    trafficTier: 'low',
  },
  {
    slug: 'work-19',
    title: '雪国铁道旅人',
    contentType: ContentType.Manga,
    author: '北川',
    group: '白箱制作组',
    description: '大雪封山时的卧铺列车餐车里，素不相识的两位旅人共同度过漫长的一夜。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 15,
    endingTag: 'OE',
    genreTags: ['公路片', '季节物语', '治愈'],
    trafficTier: 'low',
  },
  {
    slug: 'work-20',
    title: '长乐坊药铺志异',
    contentType: ContentType.Novel,
    author: '清徽',
    group: '清溪文社',
    description: '架空盛唐坊市间一间只在子时开门的草药铺，收录七则人情冷暖的志怪小传。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Long,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 14,
    endingTag: 'HE',
    genreTags: ['古风', '架空历史', '奇幻', '群像'],
    trafficTier: 'low',
  },
  {
    slug: 'work-21',
    title: '天台广播站 89.5',
    contentType: ContentType.Manga,
    author: '七海',
    group: '柠檬汽水组',
    description: '高中午休限定校园广播节目的幕后搭档，用点歌单传递全校同学的秘密心事。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 2,
    draftChapters: 0,
    createdDaysAgo: 13,
    endingTag: 'HE',
    genreTags: ['校园', '音乐', '日常', '暗恋'],
    trafficTier: 'low',
  },
  {
    slug: 'work-22',
    title: '雨季的二手相机店',
    contentType: ContentType.Manga,
    author: '沈禾',
    group: '拾光汉化组',
    description: '修理老式机械相机的店主从一卷未冲洗的胶卷里，重新串起十年前的夏日记忆。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 12,
    endingTag: 'HE',
    genreTags: ['治愈', '微虐', '日常'],
    trafficTier: 'low',
  },
  {
    slug: 'work-23',
    title: '海盐苏打与旧漫画',
    contentType: ContentType.Manga,
    author: '青橘',
    description: '暑假在海边外婆家开旧书摊时，结识了每天来租三本少女漫的邻镇学姐。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 11,
    endingTag: 'HE',
    genreTags: ['年下', '校园', '治愈', '季节物语'],
    trafficTier: 'low',
  },
  {
    slug: 'work-24',
    title: '白昼梦游指南',
    contentType: ContentType.Novel,
    author: '浅川',
    description: '能够进入他人白日梦境的失眠症患者，在城市轻轨上遇见了唯一不会醒来的同行者。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 10,
    endingTag: 'OE',
    genreTags: ['奇幻', '悬疑', '科幻'],
    trafficTier: 'low',
  },
  {
    slug: 'work-25',
    title: '旧城猫咖物语',
    contentType: ContentType.Manga,
    author: '苏叶',
    group: '白箱制作组',
    description: '刚上线的新连载样本（零阅读量，验证排行零值排序与占位展示）。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 3,
    endingTag: 'HE',
    genreTags: ['日常', '治愈', '轻喜剧'],
    trafficTier: 'none',
  },
  {
    slug: 'work-26',
    title: '深秋寄往春天的明信片',
    contentType: ContentType.Novel,
    author: '周南',
    description: '刚上架的完结短篇样本（零阅读量，验证筛选与排行边界态）。',
    serialStatus: SerialStatus.Completed,
    lengthType: LengthType.Short,
    status: PublishStatus.Published,
    hasCover: true,
    publishedChapters: 1,
    draftChapters: 0,
    createdDaysAgo: 2,
    endingTag: 'HE',
    genreTags: ['治愈', '季节物语'],
    trafficTier: 'none',
  },
  {
    slug: 'seed-draft',
    title: '雨夜便利店',
    contentType: ContentType.Manga,
    author: '沈禾',
    group: '拾光汉化组',
    description: '凌晨两点的街角便利店，只有下雨天才会推门而入的常客带来的奇幻短篇。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Short,
    status: PublishStatus.Draft,
    hasCover: true,
    coverKey: 'Cover/seed-work-draft-cover.png',
    publishedChapters: 0,
    draftChapters: 1,
    createdDaysAgo: 9,
    genreTags: ['职场', '奇幻'],
    trafficTier: 'none',
  },
  {
    slug: 'work-28',
    title: '空白画室（零话草稿）',
    contentType: ContentType.Manga,
    author: '林雾',
    group: '白箱制作组',
    description: '0 话草稿作品样本，用于验证书库画廊与紧凑表中禁用直接上架按钮。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Short,
    status: PublishStatus.Draft,
    hasCover: true,
    publishedChapters: 0,
    draftChapters: 0,
    createdDaysAgo: 8,
    genreTags: ['校园', '日常'],
    trafficTier: 'none',
  },
  {
    slug: 'work-29',
    title: '未落笔的序章',
    contentType: ContentType.Novel,
    author: '许砚',
    description: '无封面且 0 话的小说草稿样本。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Draft,
    hasCover: false,
    publishedChapters: 0,
    draftChapters: 0,
    createdDaysAgo: 7,
    genreTags: ['慢热'],
    trafficTier: 'none',
  },
  {
    slug: 'work-30',
    title: '樱花季的临时社团',
    contentType: ContentType.Manga,
    author: '七海',
    group: '柠檬汽水组',
    description: '已备好两话待发草稿的新连载，可直接体验批量发布与上架流。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Draft,
    hasCover: true,
    publishedChapters: 0,
    draftChapters: 2,
    createdDaysAgo: 6,
    endingTag: 'HE',
    genreTags: ['校园', '轻喜剧', '群像'],
    trafficTier: 'none',
  },
  {
    slug: 'work-31',
    title: '暮色钟表匠',
    contentType: ContentType.Novel,
    author: '陆离',
    description: '包含一话已就绪小说草稿的奇幻中篇，方便演练草稿转正。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Medium,
    status: PublishStatus.Draft,
    hasCover: true,
    publishedChapters: 0,
    draftChapters: 1,
    createdDaysAgo: 5,
    endingTag: 'OE',
    genreTags: ['奇幻', '架空历史'],
    trafficTier: 'none',
  },
  {
    slug: 'work-32',
    title: '冬夜火锅联盟',
    contentType: ContentType.Manga,
    author: '柚子盐',
    group: '拾光汉化组',
    description: '四位合租室友每逢降温必开一锅番茄肥牛的治愈美食日常草稿。',
    serialStatus: SerialStatus.Serializing,
    lengthType: LengthType.Short,
    status: PublishStatus.Draft,
    hasCover: true,
    publishedChapters: 0,
    draftChapters: 1,
    createdDaysAgo: 4,
    endingTag: 'HE',
    genreTags: ['合租', '美食', '日常', '治愈'],
    trafficTier: 'none',
  },
];

const FEEDBACK_SEEDS: Array<{
  content: string;
  contact: string | null;
}> = [
  { content: '手机端单页切换很顺手，顺便催更一下雨夜便利店～', contact: '@moelian_reader' },
  { content: '小说阅读页的暖色调很护眼，希望能增加更多冬日治愈中篇。', contact: null },
  {
    content: '《晴空下的图书馆》画风好温柔，期待新话尽快上线！',
    contact: 'reader-lin@example.com',
  },
  { content: '条漫模式的上下留白很舒服，iPad 横屏翻页也没有卡顿。', contact: null },
  {
    content: '《冬日茶话会》大结局看哭了，谢谢汉化组与作者带来这么温暖的故事。',
    contact: 'tea-lover@example.com',
  },
  {
    content: '建议书库筛选页可以记住上次选择的排序方式，每次切回来都会重置。',
    contact: '@ux_notes',
  },
  { content: '《星轨邮差》的世界观设定太惊艳了，希望能看到番外篇！', contact: null },
  {
    content: '搜索功能支持按作者名查到全部作品，找同作者合集非常方便。',
    contact: 'bookworm@example.com',
  },
  { content: '《阁楼合租公约》笑到停不下来，半夜看的时候差点吵醒室友。', contact: null },
  { content: '小说阅读器里字号调到最大时行距刚刚好，点个赞。', contact: '@night_owl' },
  {
    content: '请问《雾港钟楼谜案》后续还会有姊妹篇吗？推理节奏很紧凑。',
    contact: 'mystery@example.com',
  },
  { content: '《向日葵与旧电车》的色调太夏天了，收藏进年度最爱书单！', contact: null },
  { content: '希望标签页能按作品数量排序，一眼找到最热门的题材分类。', contact: '@tag_hunter' },
  { content: '今天在地铁上把《青石巷灯火记》一口气补完了，意犹未尽。', contact: null },
  {
    content: '《茶室里的第六张唱片》里提到的爵士曲单真的去搜来听了，氛围拉满。',
    contact: 'vinyl@example.com',
  },
  { content: '漫画双页模式从右往左翻页很符合纸质单行本习惯，感谢支持 RTL！', contact: null },
  { content: '《午夜烘焙实验室》看得我凌晨一点下单了黄油可颂……', contact: '@croissant_fan' },
  { content: '读者分类投票的交互很轻巧，看完最后一话随手点选标签毫无负担。', contact: null },
  {
    content: '《银杏落尽前请回信》后劲太大，虽然是 BE 但每一封信都写得真挚。',
    contact: 'autumn@example.com',
  },
  {
    content: '反馈一个小细节：长标题作品在移动端详情页顶部换行稍微有点紧。',
    contact: '@mobile_qa',
  },
  { content: '《玻璃温室的植物图鉴》分镜好细腻，能感受到作者对植物的热爱。', contact: null },
  {
    content: '《加班后的二十四小时书店》简直是打工人的精神角落，太有共鸣了。',
    contact: 'office996@example.com',
  },
  { content: '很喜欢站内没有弹窗广告的纯粹阅读体验，祝 Moelian 越办越好！', contact: null },
  { content: '《异界花店营业中》每话结尾的小花语科普都很有意思。', contact: '@flora_magic' },
  { content: '章节目录支持倒序查看最新话真的很省事，追连载效率高多了。', contact: null },
  {
    content: '《弦乐四重奏的休止符》描写排练室光影的那一段文字美极了。',
    contact: 'cello@example.com',
  },
  { content: '请问后面会不会支持自定义阅读背景色，比如淡青纸色？', contact: '@paper_theme' },
  { content: '《长乐坊药铺志异》第一卷收束得很漂亮，期待第二卷开篇。', contact: null },
  {
    content: '《雪国铁道旅人》短小精悍，非常适合睡前十五分钟慢慢读完。',
    contact: 'snow-train@example.com',
  },
  { content: '从朋友推荐过来的，一口气收藏了七八部治愈短篇，宝藏站点！', contact: null },
];

const FLAGSHIP_MANGA_TITLES: Array<string> = [
  '遗落的借阅卡',
  '窗边的薄荷糖',
  '雨后的旧书架',
  '午休时的铅笔素描',
  '三楼阅览室的微风',
  '夹在诗集里的银杏叶',
  '停电傍晚的手电筒',
  '闭馆前的最后十分钟',
  '文化祭值班表',
  '屋顶上的乌云与汽水',
  '旧馆搬迁清单',
  '未归还的笔记本',
  '初秋的围巾与书袋',
  '星期三的静音角落',
  '借阅章的墨水味',
  '社团招新海报',
  '走廊尽头的夕阳',
  '期中考试后的晴天',
  '雨伞下的回家路',
  '冬至前的暖气片',
  '雪落窗台之时',
  '新年第一册推荐书',
  '雨季的回信（待发）',
  '春分特别番外（待发）',
];

const FLAGSHIP_NOVEL_TITLES: Array<string> = [
  '雾气与红茶',
  '初雪与归途',
  '阁楼里的铜风铃',
  '黄油饼干的配方',
  '炉火旁的旧书签',
  '十二月的长信',
  '玻璃窗上的霜花',
  '巷口亮起的第六盏灯',
  '柑橘与热可可',
  '留声机里的冬夜',
  '迟到的圣诞明信片',
  '书页间的批注',
  '雪停后的石阶',
  '旧相册与围巾',
  '除夕夜的清茶',
  '新年初诣的祈愿签',
  '一月的晴朗午后',
  '窗台上的水仙芽',
  '立春前的最后一场雪',
  '重逢在旧书市',
  '融雪时的檐下滴水',
  '约定好的下一册',
  '暖风吹翻的扉页',
  '尾声 · 春日茶话会',
];

const truncateAllTables = async (tx: DbTransactionClient): Promise<void> => {
  const tables = joinSql(TRUNCATE_TABLES.map((name) => pgIdent(name)));
  await tx.execute(
    tx.raw.sql`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`.affectedCount().build(),
  );
};

const toUtcHourStart = (timestampMs: number): Date =>
  new Date(Math.floor(timestampMs / HOUR_MS) * HOUR_MS);

const clampToWindow = (targetMs: number, minMs: number, maxMs: number): Date =>
  new Date(Math.min(maxMs, Math.max(minMs, targetMs)));

const buildNovelBlocks = (
  workTitle: string,
  chapterTitle: string,
  chapterOrder: number,
  includeIllustration: boolean,
): Array<NovelIndexBlock> => {
  if (workTitle === '冬日茶话会' && chapterOrder === 1) {
    return [
      {
        type: 'text',
        content:
          '十二月的午后，阁楼书房的玻璃窗蒙了一层薄薄的雾气。瓷壶里的红茶刚冒出第二缕白烟，桌角摊开的旧笔记本就已经被暖风吹翻了两页。',
      },
      { type: 'img', url: 'scene-1' },
      {
        type: 'text',
        content:
          '林栖把烤好的黄油饼干推到窗台边，笑着说：“今天不聊截止日期，只聊我们冬天最想重读的那一册故事。”话音刚落，檐下的风铃便轻声应和了一拍。',
      },
    ];
  }

  const blocks: Array<NovelIndexBlock> = [
    {
      type: 'text',
      content: `《${workTitle}》${chapterTitle}的午后安静而缓慢，窗外光影沿着木质书架一寸寸移动，空气里浮着淡淡的纸墨与茶香。`,
    },
  ];
  if (includeIllustration) {
    blocks.push({ type: 'img', url: 'scene-1' });
  }
  blocks.push({
    type: 'text',
    content:
      '她们在桌角记下这一页的新批注，约定下次见面时再把未完的故事补上。远处的钟声沉入暮色，时间仿佛在这一刻变得格外宽容。',
  });
  return blocks;
};

const formatChapterTitle = (spec: SeedWorkSpec, order: number, isDraft: boolean): string => {
  if (spec.slug === 'seed-manga') {
    const suffix = FLAGSHIP_MANGA_TITLES[order - 1] ?? `书房日常 ${order}`;
    return `第${order}话 ${suffix}`;
  }
  if (spec.slug === 'seed-novel') {
    const suffix = FLAGSHIP_NOVEL_TITLES[order - 1] ?? `冬日片段 ${order}`;
    return `第${order}章 ${suffix}`;
  }
  if (spec.slug === 'seed-draft') {
    return '第一话 凌晨两点的伞';
  }
  const unit = spec.contentType === ContentType.Manga ? '话' : '章';
  const draftMark = isDraft ? '（待发）' : '';
  return `第${order}${unit} ${spec.title.slice(0, 6)} · 节选${order}${draftMark}`;
};

export const seedDevDatabase = async (
  db: DbClient,
  options: SeedDevDatabaseOptions = {},
): Promise<SeedDevDatabaseResult> => {
  const mode = options.mode ?? 'if-empty';
  const bcryptRounds = options.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;
  const now = options.now ?? new Date();

  const allAssets: Array<SeedAssetFile> = [];
  const resourcePayloads: Array<{
    type: ResourceType;
    key: string;
    size: bigint;
    status: ResourceStatus;
  }> = [];

  for (let i = 0; i < ADMIN_SPECS.length; i += 1) {
    const spec = ADMIN_SPECS[i];
    if (spec?.avatarKey !== undefined) {
      const asset = createAvatarAsset(spec.avatarKey, i);
      allAssets.push(asset);
      resourcePayloads.push({
        type: ResourceType.Avatar,
        key: asset.key,
        size: BigInt(asset.size),
        status: ResourceStatus.Active,
      });
    }
  }

  const tagCoverKeys = new Map<string, string>();
  for (let i = 0; i < TAG_COVER_COUNT; i += 1) {
    const tagName = GENRE_TAGS[i];
    if (tagName === undefined) continue;
    const key = `Cover/seed-tag-${String(i + 1).padStart(2, '0')}.png`;
    const asset = createCoverAsset(key, i + 2);
    allAssets.push(asset);
    tagCoverKeys.set(tagName, key);
    resourcePayloads.push({
      type: ResourceType.Cover,
      key: asset.key,
      size: BigInt(asset.size),
      status: ResourceStatus.Active,
    });
  }

  const workCoverKeys = new Map<number, string>();
  const pendingChapters: Array<PendingChapterRecord> = [];

  for (let workIndex = 0; workIndex < WORK_SPECS.length; workIndex += 1) {
    const spec = WORK_SPECS[workIndex];
    if (!spec) continue;

    if (spec.hasCover) {
      const coverKey = spec.coverKey ?? `Cover/seed-${spec.slug}-cover.png`;
      const asset = createCoverAsset(coverKey, workIndex);
      allAssets.push(asset);
      workCoverKeys.set(workIndex, coverKey);
      resourcePayloads.push({
        type: ResourceType.Cover,
        key: asset.key,
        size: BigInt(asset.size),
        status: ResourceStatus.Active,
      });
    }

    const totalChapters = spec.publishedChapters + spec.draftChapters;
    for (let order = 1; order <= totalChapters; order += 1) {
      const isDraft = order > spec.publishedChapters;
      const title = formatChapterTitle(spec, order, isDraft);
      const publishedAt = isDraft
        ? null
        : new Date(
            now.getTime() -
              Math.max(
                1,
                spec.createdDaysAgo - Math.floor((order * 24) / Math.max(1, totalChapters)),
              ) *
                DAY_MS,
          );

      if (spec.contentType === ContentType.Manga) {
        const prefix = `ExtractManga/${spec.slug}/ch-${order}/`;
        const pageCount = spec.slug === 'seed-manga' && order <= 3 ? 3 : 2;
        const chapterAsset = createMangaChapterAsset(prefix, pageCount, workIndex + order);
        allAssets.push(...chapterAsset.files);
        resourcePayloads.push({
          type: ResourceType.ExtractManga,
          key: chapterAsset.prefix,
          size: BigInt(chapterAsset.totalBytes),
          status: ResourceStatus.Active,
        });
        pendingChapters.push({
          workIndex,
          title,
          sortOrder: order,
          pageCount: chapterAsset.pageCount,
          wordCount: null,
          productKey: chapterAsset.prefix,
          status: isDraft ? PublishStatus.Draft : PublishStatus.Published,
          publishedAt,
          uploaderIndex: (workIndex + order) % 5,
        });
      } else {
        const prefix = `ExtractNovel/${spec.slug}/ch-${order}/`;
        const includeIllustration = spec.slug === 'seed-novel' && order === 1;
        const blocks = buildNovelBlocks(spec.title, title, order, includeIllustration);
        const chapterAsset = createNovelChapterAsset(
          prefix,
          blocks,
          includeIllustration ? ['scene-1'] : [],
        );
        allAssets.push(...chapterAsset.files);
        resourcePayloads.push({
          type: ResourceType.ExtractNovel,
          key: chapterAsset.prefix,
          size: BigInt(chapterAsset.totalBytes),
          status: ResourceStatus.Active,
        });
        pendingChapters.push({
          workIndex,
          title,
          sortOrder: order,
          pageCount: null,
          wordCount: chapterAsset.wordCount,
          productKey: chapterAsset.prefix,
          status: isDraft ? PublishStatus.Draft : PublishStatus.Published,
          publishedAt,
          uploaderIndex: (workIndex + order) % 5,
        });
      }
    }
  }

  if (mode === 'if-empty') {
    const existingAdmins = await countRows(db.orm.public.Admin);
    if (existingAdmins > 0) {
      if (options.storageDir !== undefined) {
        await writeSeedAssets(options.storageDir, allAssets, { overwrite: false });
      }
      return { status: 'skipped', accounts: DEV_SEED_ACCOUNTS };
    }
  }

  // 在事务外完成 bcrypt 哈希计算，避免慢计算拉长数据库事务锁持有时间。
  const [adminPasswordHash, editorPasswordHash] = await Promise.all([
    bcrypt.hash(DEV_SEED_ACCOUNTS.admin.password, bcryptRounds),
    bcrypt.hash(DEV_SEED_ACCOUNTS.editor.password, bcryptRounds),
  ]);

  const txResult = await db.transaction(
    async (tx) => {
      if (mode === 'if-empty') {
        const existingAdmins = await countRows(tx.orm.public.Admin);
        if (existingAdmins > 0) {
          return { status: 'skipped' as const };
        }
      } else {
        await truncateAllTables(tx);
      }

      const createdResources = await tx.orm.public.Resource.select('id', 'key').createAll(
        resourcePayloads,
      );
      const resourceIdByKey = new Map(createdResources.map((item) => [item.key, item.id]));
      const requireResourceId = (key: string): number => {
        const id = resourceIdByKey.get(key);
        if (id === undefined) {
          throw new Error(`Missing seed resource: ${key}`);
        }
        return id;
      };

      const createdAdmins = await tx.orm.public.Admin.select('id', 'username').createAll(
        ADMIN_SPECS.map((spec) => ({
          username: spec.username,
          nickname: spec.nickname,
          password: spec.useAdminPassword ? adminPasswordHash : editorPasswordHash,
          status: spec.status,
          avatar_id: spec.avatarKey ? requireResourceId(spec.avatarKey) : null,
        })),
      );
      const activeAdminIds = createdAdmins.slice(0, 5).map((item) => item.id);
      const pickAdminId = (index: number): number => {
        const id = activeAdminIds[index % activeAdminIds.length] ?? createdAdmins[0]?.id;
        if (id === undefined) {
          throw new Error('Missing seed admin');
        }
        return id;
      };

      const tagPayloads: Array<{ name: string; kind: TagKind; cover_id: number | null }> = [
        ...ENDING_TAGS.map((name) => ({ name, kind: TagKind.Ending, cover_id: null })),
        ...GENRE_TAGS.map((name) => {
          const coverKey = tagCoverKeys.get(name);
          return {
            name,
            kind: TagKind.Genre,
            cover_id: coverKey ? requireResourceId(coverKey) : null,
          };
        }),
      ];
      const createdTags = await tx.orm.public.Tag.select('id', 'name').createAll(tagPayloads);
      const tagIdByName = new Map(createdTags.map((item) => [item.name, item.id]));
      const requireTagId = (name: string): number => {
        const id = tagIdByName.get(name);
        if (id === undefined) {
          throw new Error(`Missing seed tag: ${name}`);
        }
        return id;
      };

      const createdWorks = await tx.orm.public.Work.select('id', 'content_type').createAll(
        WORK_SPECS.map((spec, index) => {
          const createdAt = new Date(now.getTime() - spec.createdDaysAgo * DAY_MS);
          const publishedAt = spec.status === PublishStatus.Published ? createdAt : null;
          const lastChapterAt =
            spec.status === PublishStatus.Published && spec.publishedChapters > 0
              ? new Date(
                  now.getTime() -
                    Math.max(1, Math.min(spec.createdDaysAgo, 2 + (index % 9))) * DAY_MS,
                )
              : null;
          const coverKey = workCoverKeys.get(index);
          return {
            title: spec.title,
            content_type: spec.contentType,
            author: spec.author,
            group: spec.group ?? null,
            ...buildWorkSearchCompactFields(spec),
            description: spec.description,
            serial_status: spec.serialStatus,
            length_type: spec.lengthType,
            status: spec.status,
            published_at: publishedAt,
            last_chapter_published_at: lastChapterAt,
            cover_id: coverKey ? requireResourceId(coverKey) : null,
            creator_id: pickAdminId(index),
            created_at: createdAt,
          };
        }),
      );

      const workTagPayloads: Array<{ work_id: number; tag_id: number }> = [];
      for (let i = 0; i < WORK_SPECS.length; i += 1) {
        const spec = WORK_SPECS[i];
        const work = createdWorks[i];
        if (!spec || !work) continue;
        if (spec.endingTag !== undefined) {
          workTagPayloads.push({ work_id: work.id, tag_id: requireTagId(spec.endingTag) });
        }
        for (const genre of spec.genreTags) {
          workTagPayloads.push({ work_id: work.id, tag_id: requireTagId(genre) });
        }
      }
      await tx.orm.public.WorkTag.createAndCount(workTagPayloads);

      const createdChapters = await tx.orm.public.Chapter.select(
        'id',
        'work_id',
        'sort_order',
        'status',
      ).createAll(
        pendingChapters.map((item) => {
          const work = createdWorks[item.workIndex];
          if (!work) {
            throw new Error(`Missing seed work at index ${item.workIndex}`);
          }
          return {
            work_id: work.id,
            title: item.title,
            sort_order: item.sortOrder,
            page_count: item.pageCount,
            word_count: item.wordCount,
            product_id: requireResourceId(item.productKey),
            status: item.status,
            published_at: item.publishedAt,
            uploader_id: pickAdminId(item.uploaderIndex),
          };
        }),
      );

      const publishedChaptersByWork = new Map<number, Array<{ id: number; sortOrder: number }>>();
      for (const ch of createdChapters) {
        if (ch.status !== PublishStatus.Published) continue;
        const list = publishedChaptersByWork.get(ch.work_id) ?? [];
        list.push({ id: ch.id, sortOrder: ch.sort_order });
        publishedChaptersByWork.set(ch.work_id, list);
      }

      const feedbackRows = FEEDBACK_SEEDS.map((item, idx) => ({
        content: item.content,
        contact: item.contact,
        created_at: new Date(now.getTime() - (idx * 22 + 2) * HOUR_MS),
      }));
      await tx.orm.public.Feedback.createAndCount(feedbackRows);

      // 为前 8 部已上架作品生成覆盖全部 3 种场景的读者分类提交，便于验证筛选与投票统计。
      const classificationSpecs: Array<{
        workIndex: number;
        scene: ReaderClassificationScene;
        endingTag?: 'HE' | 'BE' | 'OE';
        tags: Array<string>;
        daysAgo: number;
      }> = [
        {
          workIndex: 0,
          scene: ReaderClassificationScene.FirstChapter,
          tags: ['校园', '治愈'],
          daysAgo: 8,
        },
        {
          workIndex: 0,
          scene: ReaderClassificationScene.SerialLatestChapter,
          tags: ['日常', '慢热'],
          daysAgo: 2,
        },
        {
          workIndex: 1,
          scene: ReaderClassificationScene.CompletedLastChapter,
          endingTag: 'HE',
          tags: ['治愈', '日常'],
          daysAgo: 3,
        },
        {
          workIndex: 1,
          scene: ReaderClassificationScene.FirstChapter,
          tags: ['季节物语', '美食'],
          daysAgo: 9,
        },
        {
          workIndex: 2,
          scene: ReaderClassificationScene.FirstChapter,
          tags: ['悬疑', '推理'],
          daysAgo: 5,
        },
        {
          workIndex: 2,
          scene: ReaderClassificationScene.SerialLatestChapter,
          tags: ['奇幻', '慢热'],
          daysAgo: 1,
        },
        {
          workIndex: 3,
          scene: ReaderClassificationScene.CompletedLastChapter,
          endingTag: 'BE',
          tags: ['微虐', '暗恋'],
          daysAgo: 6,
        },
        {
          workIndex: 4,
          scene: ReaderClassificationScene.CompletedLastChapter,
          endingTag: 'HE',
          tags: ['校园', '公路片'],
          daysAgo: 4,
        },
        {
          workIndex: 5,
          scene: ReaderClassificationScene.SerialLatestChapter,
          tags: ['职场', '音乐'],
          daysAgo: 3,
        },
        {
          workIndex: 6,
          scene: ReaderClassificationScene.FirstChapter,
          tags: ['科幻', '治愈'],
          daysAgo: 7,
        },
        {
          workIndex: 7,
          scene: ReaderClassificationScene.FirstChapter,
          tags: ['合租', '轻喜剧'],
          daysAgo: 4,
        },
        {
          workIndex: 8,
          scene: ReaderClassificationScene.CompletedLastChapter,
          endingTag: 'HE',
          tags: ['古风', '慢热'],
          daysAgo: 5,
        },
        {
          workIndex: 9,
          scene: ReaderClassificationScene.SerialLatestChapter,
          tags: ['美食', '日常'],
          daysAgo: 2,
        },
        {
          workIndex: 10,
          scene: ReaderClassificationScene.CompletedLastChapter,
          endingTag: 'HE',
          tags: ['校园', '治愈'],
          daysAgo: 6,
        },
      ];

      const classificationPayloads: Array<{
        work_id: number;
        chapter_id: number;
        scene: ReaderClassificationScene;
        ending_tag_id: number | null;
        request_id: string;
        created_at: Date;
      }> = [];
      const classificationTagNames: Array<Array<string>> = [];
      for (const spec of classificationSpecs) {
        const work = createdWorks[spec.workIndex];
        if (!work) continue;
        const workChapters = publishedChaptersByWork.get(work.id) ?? [];
        const targetChapter =
          spec.scene === ReaderClassificationScene.FirstChapter
            ? workChapters[0]
            : workChapters.at(-1);
        if (!targetChapter) continue;
        classificationPayloads.push({
          work_id: work.id,
          chapter_id: targetChapter.id,
          scene: spec.scene,
          ending_tag_id: spec.endingTag ? requireTagId(spec.endingTag) : null,
          request_id: randomUUID(),
          created_at: new Date(now.getTime() - spec.daysAgo * DAY_MS),
        });
        classificationTagNames.push(spec.tags);
      }

      const createdClassifications =
        await tx.orm.public.ReaderClassificationSubmission.select('id').createAll(
          classificationPayloads,
        );
      const classificationTags: Array<{ submission_id: number; tag_id: number }> = [];
      createdClassifications.forEach((submission, idx) => {
        for (const tagName of classificationTagNames[idx] ?? []) {
          classificationTags.push({
            submission_id: submission.id,
            tag_id: requireTagId(tagName),
          });
        }
      });
      await tx.orm.public.ReaderClassificationSubmissionTag.createAndCount(classificationTags);

      const analyticsRows: Array<{
        event_id: string;
        event_type: string;
        work_id?: number | null;
        chapter_id?: number | null;
        reading_attempt_id?: string | null;
        reading_session_id?: string | null;
        received_at: Date;
        properties: JsonValue;
      }> = [];
      const hourlyRows: Array<{
        stat_hour: Date;
        work_id: number;
        detail_views: bigint;
        chapter_views: bigint;
        chapter_completions: bigint;
      }> = [];
      // 以站点自然日零点为锚点生成近 30 天趋势，并钳制在 now 之前，消除跨零点错日与未来时间点。
      const todaySiteStartMs = siteDayStart(formatSiteDate(now)).getTime();
      const nowMs = now.getTime();

      for (let dayOffset = SEED_TREND_DAYS - 1; dayOffset >= 0; dayOffset -= 1) {
        const dayStartMs = todaySiteStartMs - dayOffset * DAY_MS;
        const dayEndMs = Math.min(dayStartMs + DAY_MS - 1, nowMs);
        const anchorMs = Math.min(dayStartMs + 14 * HOUR_MS + 15 * MINUTE_MS, dayEndMs);
        const statHour = toUtcHourStart(anchorMs);

        for (let workIndex = 0; workIndex < WORK_SPECS.length; workIndex += 1) {
          const spec = WORK_SPECS[workIndex];
          const work = createdWorks[workIndex];
          if (!spec || !work || spec.trafficTier === 'none') continue;
          const workChapters = publishedChaptersByWork.get(work.id) ?? [];
          if (workChapters.length === 0) continue;

          // 按档位控制采样频次与活跃度，使 30 天总行数保持在千级以兼顾启动速度与三页排行区分度。
          if (spec.trafficTier === 'high' && dayOffset % 2 !== workIndex % 2) continue;
          if (spec.trafficTier === 'medium' && dayOffset % 3 !== workIndex % 3) continue;
          if (spec.trafficTier === 'low' && dayOffset % 6 !== workIndex % 6) continue;

          const detailCount =
            spec.trafficTier === 'flagship'
              ? 3 + ((dayOffset + workIndex) % 3)
              : spec.trafficTier === 'high'
                ? 2 + ((dayOffset + workIndex) % 2)
                : 1 + (workIndex % 2);
          const readCount =
            spec.trafficTier === 'flagship'
              ? 4 + ((dayOffset + workIndex) % 3)
              : spec.trafficTier === 'high'
                ? 2 + (dayOffset % 2)
                : 1;
          const completeCount = Math.max(1, readCount - ((dayOffset + workIndex) % 2));

          for (let i = 0; i < detailCount; i += 1) {
            analyticsRows.push({
              event_id: randomUUID(),
              event_type: WORK_ANALYTICS_EVENT_TYPES.detail,
              work_id: work.id,
              received_at: clampToWindow(
                anchorMs + (workIndex + i) * MINUTE_MS,
                dayStartMs,
                dayEndMs,
              ),
              properties: {},
            });
          }

          for (let i = 0; i < readCount; i += 1) {
            const attemptId = randomUUID();
            const sessionId = randomUUID();
            // 主力作品轮询全部已发布章节，确保单作分析章节表第 1/2 页均有真实阅读指标。
            const chapter = workChapters[(dayOffset * 3 + i) % workChapters.length];
            if (!chapter) continue;
            const readTime = clampToWindow(
              anchorMs + (workIndex + i + 1) * 45_000,
              dayStartMs,
              dayEndMs,
            );
            analyticsRows.push({
              event_id: randomUUID(),
              event_type: WORK_ANALYTICS_EVENT_TYPES.chapter,
              work_id: work.id,
              chapter_id: chapter.id,
              reading_attempt_id: attemptId,
              reading_session_id: sessionId,
              received_at: readTime,
              properties: {},
            });
            if (i < completeCount) {
              analyticsRows.push({
                event_id: randomUUID(),
                event_type: WORK_ANALYTICS_EVENT_TYPES.chapter_complete,
                work_id: work.id,
                chapter_id: chapter.id,
                reading_attempt_id: attemptId,
                reading_session_id: sessionId,
                received_at: clampToWindow(readTime.getTime() + 40_000, dayStartMs, dayEndMs),
                properties: {},
              });
            }
          }

          hourlyRows.push({
            stat_hour: statHour,
            work_id: work.id,
            detail_views: BigInt(detailCount),
            chapter_views: BigInt(readCount),
            chapter_completions: BigInt(completeCount),
          });

          if (
            spec.trafficTier === 'flagship' ||
            (spec.trafficTier === 'high' && dayOffset % 4 === 0)
          ) {
            if (spec.contentType === ContentType.Manga) {
              analyticsRows.push({
                event_id: randomUUID(),
                event_type: CUSTOM_ANALYTICS_EVENT_CODES.workShareClick,
                work_id: work.id,
                received_at: clampToWindow(anchorMs + 20 * MINUTE_MS, dayStartMs, dayEndMs),
                properties: {},
              });
            } else {
              const firstChapter = workChapters[0];
              analyticsRows.push({
                event_id: randomUUID(),
                event_type: CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick,
                work_id: work.id,
                chapter_id: firstChapter?.id,
                received_at: clampToWindow(anchorMs + 22 * MINUTE_MS, dayStartMs, dayEndMs),
                properties: {},
              });
            }
          }
        }

        const keyword = HOT_KEYWORDS[dayOffset % HOT_KEYWORDS.length] ?? '治愈';
        analyticsRows.push({
          event_id: randomUUID(),
          event_type: CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit,
          received_at: clampToWindow(anchorMs + 30 * MINUTE_MS, dayStartMs, dayEndMs),
          properties: { keyword },
        });
      }

      await tx.orm.public.AnalyticsEvent.createAndCount(analyticsRows);
      await tx.orm.public.WorkHourlyMetric.createAndCount(hourlyRows);

      const todaySiteStartParam = pgDateParam(new Date(todaySiteStartMs));
      await tx.execute(
        tx.raw.sql`
          WITH events AS (
            SELECT
              e."id",
              e."event_type",
              e."reading_attempt_id",
              e."reading_session_id",
              e."received_at",
              date_trunc('hour', e."received_at") AS bucket_start,
              e."work_id" AS wid,
              COALESCE(e."chapter_id", 0) AS cid
            FROM "AnalyticsEvent" e
            WHERE e."work_id" IS NOT NULL
              AND e."event_type" IN (
                'work_detail_view',
                'chapter_view',
                'chapter_complete',
                'moelian.work_share_click',
                'moelian.novel_quote_share_click'
              )
          ),
          starts AS (
            SELECT DISTINCT ON ("reading_attempt_id", "reading_session_id", wid, cid)
              "reading_attempt_id",
              "reading_session_id",
              wid,
              cid,
              "received_at",
              bucket_start
            FROM events
            WHERE "event_type" = 'chapter_view'
              AND "reading_attempt_id" IS NOT NULL
              AND "reading_session_id" IS NOT NULL
              AND cid > 0
            ORDER BY "reading_attempt_id", "reading_session_id", wid, cid, "received_at", "id"
          ),
          completions AS (
            SELECT
              c."reading_attempt_id",
              c."reading_session_id",
              c."work_id",
              c."chapter_id",
              MAX(c."received_at") AS max_completed_at
            FROM "AnalyticsEvent" c
            WHERE c."event_type" = 'chapter_complete'
              AND c."reading_attempt_id" IS NOT NULL
              AND c."reading_session_id" IS NOT NULL
            GROUP BY c."reading_attempt_id", c."reading_session_id", c."work_id", c."chapter_id"
          ),
          work_union AS (
            SELECT
              bucket_start,
              wid AS work_id,
              cid AS chapter_id,
              COUNT(*) FILTER (WHERE "event_type" = 'work_detail_view')::bigint AS detail_views,
              COUNT(*) FILTER (WHERE "event_type" = 'chapter_view')::bigint AS chapter_views,
              COUNT(*) FILTER (WHERE "event_type" = 'chapter_complete')::bigint AS chapter_completions,
              0::bigint AS reading_attempts,
              0::bigint AS completed_attempts,
              COUNT(*) FILTER (WHERE "event_type" = 'moelian.work_share_click')::bigint AS share_clicks,
              COUNT(*) FILTER (WHERE "event_type" = 'moelian.novel_quote_share_click')::bigint AS quote_clicks
            FROM events
            GROUP BY 1, 2, 3
            UNION ALL
            SELECT
              s.bucket_start,
              s.wid AS work_id,
              s.cid AS chapter_id,
              0::bigint,
              0::bigint,
              0::bigint,
              COUNT(*)::bigint AS reading_attempts,
              COUNT(*) FILTER (WHERE c.max_completed_at >= s."received_at")::bigint AS completed_attempts,
              0::bigint,
              0::bigint
            FROM starts s
            LEFT JOIN completions c
              ON c."reading_attempt_id" = s."reading_attempt_id"
             AND c."reading_session_id" = s."reading_session_id"
             AND c."work_id" = s.wid
             AND c."chapter_id" = s.cid
            GROUP BY 1, 2, 3
          )
          INSERT INTO "AnalyticsWorkMetric" (
            "granularity",
            "bucket_start",
            "work_id",
            "chapter_id",
            "detail_views",
            "chapter_views",
            "chapter_completions",
            "reading_attempts",
            "completed_attempts",
            "share_clicks",
            "quote_clicks"
          )
          SELECT
            'Hour'::"AnalyticsGranularity",
            bucket_start,
            work_id,
            chapter_id,
            SUM(detail_views)::bigint,
            SUM(chapter_views)::bigint,
            SUM(chapter_completions)::bigint,
            SUM(reading_attempts)::bigint,
            SUM(completed_attempts)::bigint,
            SUM(share_clicks)::bigint,
            SUM(quote_clicks)::bigint
          FROM work_union
          GROUP BY bucket_start, work_id, chapter_id
        `
          .affectedCount()
          .build(),
      );
      await tx.execute(
        tx.raw.sql`
          WITH raw_kw AS (
            SELECT
              date_trunc('hour', e."received_at") AS bucket_start,
              TRIM(e."properties"->>'keyword') AS kw
            FROM "AnalyticsEvent" e
            WHERE e."event_type" = 'moelian.search_submit'
              AND NULLIF(TRIM(e."properties"->>'keyword'), '') IS NOT NULL
          )
          INSERT INTO "AnalyticsKeywordMetric" (
            "granularity",
            "bucket_start",
            "norm_keyword",
            "display_keyword",
            "search_count"
          )
          SELECT
            'Hour'::"AnalyticsGranularity",
            bucket_start,
            LOWER(kw),
            MIN(kw),
            COUNT(*)::bigint
          FROM raw_kw
          GROUP BY bucket_start, LOWER(kw)
        `
          .affectedCount()
          .build(),
      );
      await tx.execute(
        tx.raw.sql`
          INSERT INTO "AnalyticsWorkMetric" (
            "granularity",
            "bucket_start",
            "work_id",
            "chapter_id",
            "detail_views",
            "chapter_views",
            "chapter_completions",
            "reading_attempts",
            "completed_attempts",
            "share_clicks",
            "quote_clicks"
          )
          SELECT
            'Day'::"AnalyticsGranularity",
            date_trunc('day', m."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE},
            m."work_id",
            m."chapter_id",
            SUM(m."detail_views")::bigint,
            SUM(m."chapter_views")::bigint,
            SUM(m."chapter_completions")::bigint,
            SUM(m."reading_attempts")::bigint,
            SUM(m."completed_attempts")::bigint,
            SUM(m."share_clicks")::bigint,
            SUM(m."quote_clicks")::bigint
          FROM "AnalyticsWorkMetric" m
          WHERE m."granularity" = 'Hour'
            AND m."bucket_start" < ${todaySiteStartParam}
          GROUP BY 2, 3, 4
        `
          .affectedCount()
          .build(),
      );
      await tx.execute(
        tx.raw.sql`
          INSERT INTO "AnalyticsKeywordMetric" (
            "granularity",
            "bucket_start",
            "norm_keyword",
            "display_keyword",
            "search_count"
          )
          SELECT
            'Day'::"AnalyticsGranularity",
            date_trunc('day', m."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE},
            m."norm_keyword",
            MIN(m."display_keyword"),
            SUM(m."search_count")::bigint
          FROM "AnalyticsKeywordMetric" m
          WHERE m."granularity" = 'Hour'
            AND m."bucket_start" < ${todaySiteStartParam}
          GROUP BY 2, 3
        `
          .affectedCount()
          .build(),
      );
      await tx.execute(
        tx.raw.sql`
          INSERT INTO "AnalyticsWorkMetric" (
            "granularity",
            "bucket_start",
            "work_id",
            "chapter_id",
            "detail_views",
            "chapter_views",
            "chapter_completions",
            "reading_attempts",
            "completed_attempts",
            "share_clicks",
            "quote_clicks"
          )
          SELECT
            'Week'::"AnalyticsGranularity",
            date_trunc('week', m."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE},
            m."work_id",
            m."chapter_id",
            SUM(m."detail_views")::bigint,
            SUM(m."chapter_views")::bigint,
            SUM(m."chapter_completions")::bigint,
            SUM(m."reading_attempts")::bigint,
            SUM(m."completed_attempts")::bigint,
            SUM(m."share_clicks")::bigint,
            SUM(m."quote_clicks")::bigint
          FROM "AnalyticsWorkMetric" m
          WHERE m."granularity" = 'Day'
            AND m."bucket_start" < date_trunc('week', ${todaySiteStartParam} AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE}
          GROUP BY 2, 3, 4
        `
          .affectedCount()
          .build(),
      );
      await tx.execute(
        tx.raw.sql`
          INSERT INTO "AnalyticsKeywordMetric" (
            "granularity",
            "bucket_start",
            "norm_keyword",
            "display_keyword",
            "search_count"
          )
          SELECT
            'Week'::"AnalyticsGranularity",
            date_trunc('week', m."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE},
            m."norm_keyword",
            MIN(m."display_keyword"),
            SUM(m."search_count")::bigint
          FROM "AnalyticsKeywordMetric" m
          WHERE m."granularity" = 'Day'
            AND m."bucket_start" < date_trunc('week', ${todaySiteStartParam} AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE}
          GROUP BY 2, 3
        `
          .affectedCount()
          .build(),
      );

      return {
        status: 'seeded' as const,
        counts: {
          admins: createdAdmins.length,
          tags: createdTags.length,
          works: createdWorks.length,
          chapters: createdChapters.length,
          feedbacks: feedbackRows.length,
          classifications: createdClassifications.length,
          analyticsEvents: analyticsRows.length,
        },
      };
    },
    { timeout: TX_TIMEOUT_MS },
  );

  if (txResult.status === 'skipped') {
    if (options.storageDir !== undefined) {
      await writeSeedAssets(options.storageDir, allAssets, { overwrite: false });
    }
    return { status: 'skipped', accounts: DEV_SEED_ACCOUNTS };
  }

  if (options.storageDir !== undefined) {
    await writeSeedAssets(options.storageDir, allAssets, { overwrite: true });
  }

  return {
    status: 'seeded',
    accounts: DEV_SEED_ACCOUNTS,
    counts: txResult.counts,
  };
};
