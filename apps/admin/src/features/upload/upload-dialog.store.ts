import { create } from 'zustand';

import type { AdminChapterListItem, AdminWorkListItem } from '@moelian/contracts/admin';
import type { ContentType, PublishStatus } from '@moelian/contracts/common';

type WorkUploadTarget = Pick<AdminWorkListItem, 'id' | 'title' | 'contentType' | 'status'>;
type ChapterReplaceTarget = Pick<AdminChapterListItem, 'id' | 'title' | 'status'>;

export interface WorkUploadDialogContext {
  workId: number;
  workTitle: string;
  contentType: ContentType;
  workStatus: PublishStatus;
  replaceChapter?: ChapterReplaceTarget;
}

interface UploadDialogState {
  isOpen: boolean;
  sessionId: number;
  context: WorkUploadDialogContext | null;
  openForWork: (work: WorkUploadTarget, replaceChapter?: ChapterReplaceTarget) => void;
  close: () => void;
  reset: () => void;
}

export const useUploadDialogStore = create<UploadDialogState>()((set) => ({
  isOpen: false,
  sessionId: 0,
  context: null,
  openForWork: (work, replaceChapter) =>
    set((state) => ({
      isOpen: true,
      sessionId: state.sessionId + 1,
      context: {
        workId: work.id,
        workTitle: work.title,
        contentType: work.contentType,
        workStatus: work.status,
        ...(replaceChapter !== undefined
          ? {
              replaceChapter: {
                id: replaceChapter.id,
                title: replaceChapter.title,
                status: replaceChapter.status,
              },
            }
          : {}),
      },
    })),
  close: () =>
    set({
      isOpen: false,
    }),
  reset: () =>
    set({
      isOpen: false,
      context: null,
    }),
}));
