import { ChartColumn } from 'lucide-react';

import { EmptyState } from '@/components/EmptyState';
import type { AdminWorkDetail } from '@moelian/contracts/admin';

import { formatWorkCount } from './work-display';
import type { WorkStudioSearch } from './work-search-params';

export interface WorkAnalyticsTabProps {
  readonly work: AdminWorkDetail;
  readonly search: WorkStudioSearch;
  readonly onSearchChange: (next: WorkStudioSearch) => void;
}

export const WorkAnalyticsTabPlaceholder = ({ work }: WorkAnalyticsTabProps) => (
  <EmptyState
    description={`累计详情阅读 ${formatWorkCount(work.viewCount)}、章节阅读 ${formatWorkCount(work.chapterViewCount)}、读者分类投票 ${work.classificationCount} 条。按日趋势折线与分章完读率排行将在 Slice 8 接入。`}
    icon={<ChartColumn aria-hidden="true" className="size-5" strokeWidth={1.5} />}
    title="单作阅读数据面板即将就绪"
  />
);
