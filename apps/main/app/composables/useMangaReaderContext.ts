import type { ComputedRef, InjectionKey, Ref } from 'vue';

export interface MangaReaderContext {
  readerMenu: Ref<boolean>;
  boundaryMessage: Ref<string>;
  chapterEndVisible: Ref<boolean>;
  suppressScrollNav?: Ref<boolean>;
  toggleFullscreen: () => void;
  navigateToChapter?: (chapterId: number) => boolean;
  topVisible: Ref<boolean>;
  chapterId: ComputedRef<number>;
  doublePageActive: ComputedRef<boolean>;
  scrollDirection: Ref<boolean>;
  readingMode: Ref<boolean>;
}

const MANGA_READER_CONTEXT_KEY: InjectionKey<MangaReaderContext> = Symbol('manga-reader-context');

export const provideMangaReaderContext = (context: MangaReaderContext): void => {
  provide(MANGA_READER_CONTEXT_KEY, context);
};

export const useMangaReaderContext = (): MangaReaderContext => {
  const context = inject(MANGA_READER_CONTEXT_KEY);
  if (!context) {
    throw new Error('useMangaReaderContext 必须在漫画章节阅读页内部调用');
  }
  return context;
};
