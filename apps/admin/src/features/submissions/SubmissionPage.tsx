import { Button } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { WorkspaceShell } from '@/components/WorkspaceShell';
import { ChapterPreviewModal } from '@/features/chapters/ChapterPreviewModal';
import { orpcClient } from '@/lib/orpc/client';
import { cn } from '@/lib/tv';
import type { AdminSubmissionListTab } from '@moelian/contracts/admin';
import { ContentType } from '@moelian/contracts/common';

import { SubmissionWorkCard } from './SubmissionWorkCard';
import type { Decision, PreviewTarget } from './SubmissionWorkCard';

const api = orpcClient.admin.submissions;

const TAB_LABELS: Readonly<Record<AdminSubmissionListTab, string>> = {
  users: '白名单',
  pending: '稿件审核',
  works: '投稿作品',
  history: '审核记录',
};

const CARD_CLASS = 'rounded-xl border border-separator bg-surface p-5 mb-4 wrap-break-word';

const getDecisionTitle = (decision: Decision): string => {
  if (decision.action === 'grant') {
    return decision.enabled ? '开通投稿权限' : '撤销投稿权限';
  }
  if (decision.action === 'unlock') {
    return '解除上架限制';
  }
  if (decision.action === 'takeDown') {
    return '下架并撤回待审更新';
  }
  return decision.approve ? '通过并发布' : '退回修改';
};

const executeDecision = (decision: Decision, reason: string) => {
  const trimmedReason = reason.trim();
  if (decision.action === 'grant') {
    return api.grantAccess({ params: { id: decision.id }, body: { enabled: decision.enabled } });
  }
  if (decision.action === 'unlock') {
    return api.unlockWork({ params: { id: decision.id } });
  }
  if (decision.action === 'takeDown') {
    return api.takeDownWork({ params: { id: decision.id }, body: { reason: trimmedReason } });
  }
  return api.review({
    params: { id: decision.id },
    body: {
      approve: decision.approve,
      submittedAt: decision.submittedAt,
      reason: decision.approve ? undefined : trimmedReason,
    },
  });
};

export const SubmissionPage = () => {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AdminSubmissionListTab>('users');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<Decision>();
  const [previewOpen, setPreviewOpen] = useState(false);

  const listQuery = useQuery({
    queryKey: ['submissions', tab, page],
    refetchOnWindowFocus: tab !== 'pending',
    refetchOnReconnect: tab !== 'pending',
    queryFn: () => api.list({ query: { tab, page } }),
  });

  const lookupMutation = useMutation({
    mutationFn: (value: string) => api.lookupUser({ query: { search: value } }),
  });

  const previewMutation = useMutation({
    mutationFn: async ({ title, wordCount, contentType, ...body }: PreviewTarget) => {
      const blocks = await api.preview({ body });
      if (contentType === ContentType.Manga) {
        return {
          title,
          contentType,
          chapterId: body.id,
          urls: blocks.flatMap((block) => (block.type === 'img' ? [block.url] : [])),
        };
      }
      return { title, contentType, wordCount: wordCount ?? null, blocks };
    },
    onSuccess: () => setPreviewOpen(true),
  });

  const decisionMutation = useMutation({
    mutationFn: (target: Decision) => executeDecision(target, reason),
    onSuccess: async () => {
      setDecision(undefined);
      setReason('');
      lookupMutation.reset();
      await queryClient.invalidateQueries({ queryKey: ['submissions'] });
    },
  });

  const rows = listQuery.data;
  const accounts = lookupMutation.data ?? rows?.accounts;
  const activeError =
    decisionMutation.error ?? lookupMutation.error ?? listQuery.error ?? previewMutation.error;
  const requiresReason =
    decision?.action === 'takeDown' || (decision?.action === 'review' && !decision.approve);

  const openDecisionDialog = (target: Decision) => {
    setReason('');
    setDecision(target);
    decisionMutation.reset();
  };

  const switchTab = (nextTab: AdminSubmissionListTab) => {
    setTab(nextTab);
    setPage(1);
    lookupMutation.reset();
    previewMutation.reset();
    decisionMutation.reset();
    setSearch('');
  };

  const isEmpty = tab === 'users' ? accounts?.length === 0 : rows?.works.length === 0;

  return (
    <WorkspaceShell
      maxWidth="6xl"
      toolbar={
        <div className="flex flex-wrap items-center gap-2 py-3">
          {(Object.entries(TAB_LABELS) as Array<[AdminSubmissionListTab, string]>).map(
            ([key, label]) => (
              <Button
                key={key}
                variant={key === tab ? 'primary' : 'ghost'}
                onPress={() => switchTab(key)}
              >
                {label}
              </Button>
            ),
          )}
          <Button
            variant="secondary"
            onPress={() => {
              lookupMutation.reset();
              void listQuery.refetch();
            }}
          >
            刷新
          </Button>
        </div>
      }
    >
      <div className="py-5">
        {tab === 'users' && (
          <form
            className="mb-5 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (search.trim()) {
                lookupMutation.mutate(search.trim());
              }
            }}
          >
            <input
              className="w-80 rounded-lg border border-separator px-4"
              aria-label="查找用户"
              placeholder="输入完整邮箱或 UID"
              value={search}
              onChange={(event) => {
                lookupMutation.reset();
                setSearch(event.target.value);
              }}
            />
            <Button type="submit" isDisabled={!search.trim() || lookupMutation.isPending}>
              精确查询
            </Button>
            <Button
              variant="ghost"
              onPress={() => {
                setSearch('');
                lookupMutation.reset();
              }}
            >
              返回白名单
            </Button>
          </form>
        )}

        {activeError && (
          <p role="alert" className="text-danger">
            {activeError.message}
          </p>
        )}
        {listQuery.isPending && <p>加载中…</p>}
        {isEmpty && (
          <p className="py-12 text-center text-muted">
            {lookupMutation.data ? '未找到用户' : '暂无记录'}
          </p>
        )}

        {accounts?.map((account) => (
          <section className={cn(CARD_CLASS, 'flex items-center justify-between')} key={account.id}>
            <div>
              <b>{account.nickname}</b> · UID {account.id}
              <p>
                {account.email} ·{' '}
                {!account.active ? '已禁用' : account.enabled ? '已开通' : '未开通'}
              </p>
            </div>
            <Button
              isDisabled={!account.active && !account.enabled}
              onPress={() =>
                openDecisionDialog({ action: 'grant', id: account.id, enabled: !account.enabled })
              }
            >
              {account.enabled ? '撤销权限' : '开通权限'}
            </Button>
          </section>
        ))}

        {tab !== 'users' &&
          rows?.works.map((work) => (
            <SubmissionWorkCard
              key={work.id}
              className={CARD_CLASS}
              work={work}
              tab={tab}
              onPreview={previewMutation.mutate}
              onDecision={openDecisionDialog}
            />
          ))}

        {!lookupMutation.data && (
          <div className="flex items-center justify-center gap-4">
            <Button isDisabled={page === 1} onPress={() => setPage(page - 1)}>
              上一页
            </Button>
            {page}
            <Button isDisabled={!rows?.more} onPress={() => setPage(page + 1)}>
              下一页
            </Button>
          </div>
        )}
      </div>

      {decision && (
        <dialog
          ref={(element) => {
            if (element && !element.open) {
              element.showModal();
            }
          }}
          className="
            m-auto w-96 rounded-xl bg-surface p-6 text-foreground
            backdrop:bg-scrim/40
          "
          onCancel={(event) =>
            decisionMutation.isPending ? event.preventDefault() : setDecision(undefined)
          }
        >
          <h3 className="mb-4 font-semibold">
            确认{getDecisionTitle(decision)} #{decision.id}？
          </h3>
          {requiresReason && (
            <textarea
              value={reason}
              maxLength={500}
              className="w-full rounded-lg border p-3"
              placeholder="请填写原因，作者可见"
              onChange={(event) => setReason(event.target.value)}
            />
          )}
          {decisionMutation.error && <div role="alert">{decisionMutation.error.message}</div>}
          <div className="mt-5 flex gap-3">
            <Button
              variant="ghost"
              isDisabled={decisionMutation.isPending}
              onPress={() => setDecision(undefined)}
            >
              取消
            </Button>
            <Button
              isDisabled={decisionMutation.isPending || (requiresReason && !reason.trim())}
              onPress={() => decisionMutation.mutate(decision)}
            >
              确认
            </Button>
          </div>
        </dialog>
      )}

      <ChapterPreviewModal
        isOpen={previewOpen}
        preview={previewMutation.data ?? null}
        onOpenChange={setPreviewOpen}
      />
    </WorkspaceShell>
  );
};
