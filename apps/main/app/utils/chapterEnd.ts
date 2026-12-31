import { SerialStatus } from '@moelian/contracts/common';
import type { SerialStatus as SerialStatusValue } from '@moelian/contracts/common';
import { formatChapterTitle } from '~/utils/chapterSeo';

/** 暂时隐藏阅读器章末分类采集弹窗，保留组件与存储以备后续按需恢复。 */
export const READER_CLASSIFICATION_PROMPT_ENABLED: boolean = false;

export interface ChapterEndChapterRef {
  id: number;
  sortOrder: number;
  title: string;
}

interface ChapterEndAction {
  label: string;
  to: string;
}

export interface ChapterEndState {
  hasNext: boolean;
  currentTitle: string;
  statusLabel: string;
  heading: string;
  subtitle: string;
  primaryAction: ChapterEndAction;
  prevAction: ChapterEndAction | null;
  workAction: ChapterEndAction | null;
  homeAction: ChapterEndAction;
}

export interface ChapterEndStateInput {
  contentType: 'manga' | 'novel';
  currentChapter?: ChapterEndChapterRef | null;
  nextChapter?: ChapterEndChapterRef | null;
  prevChapter?: ChapterEndChapterRef | null;
  serialStatus?: SerialStatusValue | null;
  workPath: string;
}

const buildChapterPath = (contentType: 'manga' | 'novel', id: number): string =>
  `/${contentType}/chapter/${id}`;

export const resolveChapterEndState = (input: ChapterEndStateInput): ChapterEndState => {
  const { contentType, currentChapter, nextChapter, prevChapter, serialStatus, workPath } = input;
  const currentTitle =
    currentChapter && currentChapter.id > 0
      ? formatChapterTitle(currentChapter.title, currentChapter.sortOrder, contentType)
      : '';
  const prevAction: ChapterEndAction | null = prevChapter
    ? {
        label: '上一章',
        to: buildChapterPath(contentType, prevChapter.id),
      }
    : null;
  const homeAction: ChapterEndAction = {
    label: '返回首页',
    to: '/',
  };

  if (nextChapter) {
    const nextTitle = formatChapterTitle(nextChapter.title, nextChapter.sortOrder, contentType);
    return {
      hasNext: true,
      currentTitle,
      statusLabel: contentType === 'manga' ? '本话已读完' : '本章已读完',
      heading: nextTitle,
      subtitle: '继续阅读下一章',
      primaryAction: {
        label: '下一章',
        to: buildChapterPath(contentType, nextChapter.id),
      },
      prevAction,
      workAction: {
        label: '作品详情',
        to: workPath,
      },
      homeAction,
    };
  }

  let heading = '已是最后一章';
  let subtitle = '没有下一章了';
  if (serialStatus === SerialStatus.Completed) {
    heading = '全篇已读完';
    subtitle = '没有下一章了';
  } else if (serialStatus === SerialStatus.Serializing) {
    heading = '已追平最新章';
    subtitle = '没有下一章了，敬请期待后续更新';
  }

  return {
    hasNext: false,
    currentTitle,
    statusLabel: contentType === 'manga' ? '本话已读完' : '本章已读完',
    heading,
    subtitle,
    primaryAction: {
      label: '返回作品详情',
      to: workPath,
    },
    prevAction,
    workAction: null,
    homeAction,
  };
};
