import { create } from 'zustand';

import type { ContentType, PublishStatus } from '@moelian/contracts/common';

interface WorkUploadReplaceChapter {
  id: number;
  title: string;
  status: PublishStatus;
}

export interface WorkUploadDialogContext {
  mode: 'work';
  workId: number;
  workTitle: string;
  contentType: ContentType;
  workStatus: PublishStatus;
  replaceChapter?: WorkUploadReplaceChapter;
}

interface UploadDialogState {
  isOpen: boolean;
  sessionId: number;
  context: WorkUploadDialogContext | null;
  openForWork: (context: Omit<WorkUploadDialogContext, 'mode'>) => void;
  close: () => void;
}

export const useUploadDialogStore = create<UploadDialogState>()((set) => ({
  isOpen: false,
  sessionId: 0,
  context: null,
  openForWork: (context) =>
    set((state) => ({
      isOpen: true,
      sessionId: state.sessionId + 1,
      context: { mode: 'work', ...context },
    })),
  close: () =>
    set({
      isOpen: false,
      context: null,
    }),
}));
