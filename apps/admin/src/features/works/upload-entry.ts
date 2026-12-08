import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import type { AdminChapterListItem, AdminWorkListItem } from '@moelian/contracts/admin';

export type WorkUploadTarget = Pick<AdminWorkListItem, 'id' | 'title' | 'contentType' | 'status'>;
type ChapterReplaceSource = Pick<AdminChapterListItem, 'id' | 'title' | 'status'>;

export interface WorkUploadEntry {
  readonly openUploadForWork: (target: WorkUploadTarget) => void;
  readonly openReplaceForChapter: (target: WorkUploadTarget, chapter: ChapterReplaceSource) => void;
}

export const useWorkUploadEntry = (): WorkUploadEntry => {
  const openForWork = useUploadDialogStore((state) => state.openForWork);

  return {
    openUploadForWork: (target) => {
      openForWork({
        workId: target.id,
        workTitle: target.title,
        contentType: target.contentType,
        workStatus: target.status,
      });
    },
    openReplaceForChapter: (target, chapter) => {
      openForWork({
        workId: target.id,
        workTitle: target.title,
        contentType: target.contentType,
        workStatus: target.status,
        replaceChapter: {
          id: chapter.id,
          title: chapter.title,
          status: chapter.status,
        },
      });
    },
  };
};
