import { useUploadCenterStore } from '@/features/upload/upload-center.store';
import type { AdminChapterListItem, AdminWorkListItem } from '@moelian/contracts/admin';

export type WorkUploadTarget = Pick<AdminWorkListItem, 'id' | 'title' | 'contentType' | 'status'>;
type ChapterReplaceSource = Pick<AdminChapterListItem, 'id' | 'title' | 'status'>;

export interface WorkUploadEntry {
  readonly openUploadForWork: (target: WorkUploadTarget) => void;
  readonly openReplaceForChapter: (target: WorkUploadTarget, chapter: ChapterReplaceSource) => void;
}

export const useWorkUploadEntry = (): WorkUploadEntry => {
  const openBatchImport = useUploadCenterStore((state) => state.openBatchImport);
  const openChapterReplace = useUploadCenterStore((state) => state.openChapterReplace);

  return {
    openUploadForWork: (target) => {
      openBatchImport({
        workId: target.id,
        workTitle: target.title,
        contentType: target.contentType,
        workStatus: target.status,
      });
    },
    openReplaceForChapter: (target, chapter) => {
      openChapterReplace(
        {
          workId: target.id,
          workTitle: target.title,
          contentType: target.contentType,
          workStatus: target.status,
        },
        {
          id: chapter.id,
          title: chapter.title,
          status: chapter.status,
        },
      );
    },
  };
};
