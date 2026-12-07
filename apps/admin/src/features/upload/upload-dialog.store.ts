import { create } from 'zustand';

import type { ContentType, PublishStatus } from '@moelian/contracts/common';

interface WorkUploadReplaceChapter {
  readonly id: number;
  readonly title: string;
  readonly status: PublishStatus;
}

export interface WorkUploadDialogContext {
  readonly mode: 'work';
  readonly workId: number;
  readonly workTitle: string;
  readonly contentType: ContentType;
  readonly workStatus: PublishStatus;
  readonly replaceChapter?: WorkUploadReplaceChapter;
}

export interface InboxUploadDialogContext {
  readonly mode: 'inbox';
}

export type UploadDialogContext = WorkUploadDialogContext | InboxUploadDialogContext;

interface UploadDialogState {
  readonly isOpen: boolean;
  readonly sessionId: number;
  readonly context: UploadDialogContext | null;
  readonly openForWork: (context: Omit<WorkUploadDialogContext, 'mode'>) => void;
  readonly openForInbox: () => void;
  readonly close: () => void;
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
  openForInbox: () =>
    set((state) => ({
      isOpen: true,
      sessionId: state.sessionId + 1,
      context: { mode: 'inbox' },
    })),
  close: () =>
    set({
      isOpen: false,
      context: null,
    }),
}));
