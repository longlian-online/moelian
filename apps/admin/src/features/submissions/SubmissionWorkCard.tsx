import { Button } from '@heroui/react';

import {
  CONTENT_TYPE_LABELS,
  LENGTH_TYPE_LABELS,
  SERIAL_STATUS_LABELS,
} from '@/features/works/work-display';
import type { AdminSubmissionListTab, Dashboard, Preview } from '@moelian/contracts/admin';
import { ContentType, formatSiteDateTime } from '@moelian/contracts/common';

export type Decision =
  | { action: 'grant'; id: number; enabled: boolean }
  | { action: 'review'; id: number; submittedAt: string; approve: boolean }
  | { action: 'takeDown'; id: number }
  | { action: 'unlock'; id: number };

export type PreviewTarget = Preview & {
  contentType: ContentType;
  title: string;
  wordCount?: number;
};

interface Props {
  work: Dashboard['works'][number];
  tab: AdminSubmissionListTab;
  className: string;
  onPreview: (target: PreviewTarget) => void;
  onDecision: (decision: Decision) => void;
}
export const SubmissionWorkCard = ({ work, tab, className, onPreview, onDecision }: Props) => {
  const submittedAt = work.submittedAt;
  return (
    <section className={className}>
      <h2 className="text-lg font-semibold">
        {work.title} · {work.author}
      </h2>
      <p className="text-muted">
        #{work.id} · {CONTENT_TYPE_LABELS[work.contentType]} · {LENGTH_TYPE_LABELS[work.lengthType]}{' '}
        · {SERIAL_STATUS_LABELS[work.serialStatus]} · {work.group ?? '无汉化组'} ·{' '}
        {work.tags.map((tag) => tag.name).join(' / ') || '无标签'}
      </p>
      <p className="my-3 whitespace-pre-wrap">{work.description}</p>
      {work.coverUrl && (
        <Button
          variant="secondary"
          onPress={() =>
            onPreview({
              id: work.id,
              source: 'cover',
              contentType: ContentType.Manga,
              title: '投稿封面',
            })
          }
        >
          查看封面
        </Button>
      )}
      <div className="my-3 flex flex-wrap gap-2">
        {work.chapters.map((chapter) => (
          <Button
            variant="secondary"
            key={chapter.id}
            onPress={() =>
              onPreview({
                contentType: work.contentType,
                source: 'chapter',
                id: chapter.id,
                title: chapter.title,
                wordCount: chapter.wordCount ?? undefined,
              })
            }
          >
            {chapter.pendingReplace ? '待审替换 ' : ''}
            {chapter.title} ·{' '}
            {chapter.pageCount ? `${chapter.pageCount} 页` : `${chapter.wordCount ?? 0} 字`}
          </Button>
        ))}
      </div>
      {tab === 'pending' && submittedAt ? (
        <div className="mt-3 flex gap-2">
          <Button
            variant="primary"
            onPress={() =>
              onDecision({
                action: 'review',
                id: work.id,
                submittedAt,
                approve: true,
              })
            }
          >
            通过并发布
          </Button>
          <Button
            variant="secondary"
            onPress={() =>
              onDecision({
                action: 'review',
                id: work.id,
                submittedAt,
                approve: false,
              })
            }
          >
            退回修改
          </Button>
        </div>
      ) : tab === 'works' ? (
        <div className="flex items-center justify-between">
          <p>
            {work.status === 'Published' ? '已发布' : '已下架'} {work.reason}
          </p>
          <Button
            onPress={() =>
              onDecision(
                work.blocked
                  ? { action: 'unlock', id: work.id }
                  : { action: 'takeDown', id: work.id },
              )
            }
          >
            {work.blocked ? '解除限制' : work.status === 'Published' ? '强制下架' : '限制重新上架'}
          </Button>
        </div>
      ) : (
        <p>
          {work.reviewState === 'Pending' ? '待审核' : '已处理'} {work.reason}{' '}
          {work.submittedAt ? formatSiteDateTime(work.submittedAt) : ''}
        </p>
      )}
    </section>
  );
};
