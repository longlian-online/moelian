import { Button } from '@heroui/react';
import { CloudUpload, Layers } from 'lucide-react';

import { EmptyState } from '@/components/EmptyState';
import type { AdminWorkDetail } from '@moelian/contracts/admin';

import type { WorkStudioSearch } from './work-search-params';

export interface WorkChaptersTabProps {
  readonly work: AdminWorkDetail;
  readonly search: WorkStudioSearch;
  readonly onSearchChange: (next: WorkStudioSearch) => void;
  readonly onRequestUpload: () => void;
}

export const WorkChaptersTabPlaceholder = ({ work, onRequestUpload }: WorkChaptersTabProps) => (
  <EmptyState
    action={
      <Button size="sm" type="button" variant="primary" onPress={onRequestUpload}>
        <CloudUpload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        上传章节
      </Button>
    }
    description={`当前共 ${work.totalChapterCount} 话（已发布 ${work.publishedChapterCount} 话，待发布草稿 ${work.readyDraftChapterCount} 话）。拖拽排章、后台核验预览与批量发布工作流将在 Slice 7 接入。`}
    icon={<Layers aria-hidden="true" className="size-5" strokeWidth={1.5} />}
    title="章节管理工作区即将就绪"
  />
);
