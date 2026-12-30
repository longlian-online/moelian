import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { uploadEngine } from '@/features/upload/engine';
import { chapterImporter } from '@/features/upload/importer';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import { UploadCapsule } from '@/features/upload/UploadCapsule';
import { UploadPreFlightDialog } from '@/features/upload/UploadPreFlightDialog';
import { useUploadBeforeUnloadGuard } from '@/features/upload/useUploadBeforeUnloadGuard';
import * as uploadSnapshotModule from '@/features/upload/useUploadSnapshot';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import type {
  ChapterUploadPlan,
  UploadEngineSnapshot,
  UploadJobSnapshot,
} from '@moelian/upload-engine/client';
import { INSPECTION_ERROR_CODES } from '@moelian/upload-engine/client/importer';
import type { InspectionResult } from '@moelian/upload-engine/client/importer';

const renderWithProviders = (node: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        {node}
        <ConfirmDialog />
      </LazyMotion>
    </QueryClientProvider>,
  );

const createEmptySnapshot = (
  overrides: Partial<UploadEngineSnapshot> = {},
): UploadEngineSnapshot => ({
  capsule: {
    mode: 'idle',
    focusJobId: null,
    activePhase: null,
    progressPercent: 0,
    completedUnits: 0,
    totalUnits: 0,
    queuedCount: 0,
    failedJobCount: 0,
    completedJobCount: 0,
    totalJobCount: 0,
  },
  jobs: [],
  activeJobs: [],
  completedJobs: [],
  failedJobs: [],
  hasActiveUploads: false,
  ...overrides,
});

const createJobSnapshot = (overrides: Partial<UploadJobSnapshot> = {}): UploadJobSnapshot => ({
  jobId: 'job-1',
  sourceBundleName: '晨星传-合集.zip',
  workId: 12,
  replaceChapterId: null,
  autoPublish: false,
  publishWork: false,
  createdAt: 1_700_000_000_000,
  status: 'running',
  error: null,
  progressPercent: 60,
  totalBytes: 1000,
  uploadedBytes: 600,
  completedUnits: 1,
  failedUnits: 0,
  totalUnits: 2,
  units: [],
  capabilities: {
    canPause: true,
    canResume: false,
    canRetry: false,
    canCancel: true,
    canDismiss: false,
  },
  ...overrides,
});

const createBaseInspection = (overrides: Partial<InspectionResult> = {}): InspectionResult => ({
  inspectionId: 'insp-1',
  context: {
    mode: 'work',
    workId: 12,
    contentType: ContentType.Manga,
  },
  paradigm: 'MANGA_MULTI',
  sourceBundleName: 'vol1.zip',
  items: [
    {
      itemId: 'item-1',
      title: '第一话',
      rawSourceName: '01.zip',
      contentType: ContentType.Manga,
      fileCount: 12,
      totalBytes: 2048,
      sortHint: 0,
      selectedByDefault: true,
    },
    {
      itemId: 'item-2',
      title: '第二话',
      rawSourceName: '02.zip',
      contentType: ContentType.Manga,
      fileCount: 14,
      totalBytes: 3072,
      sortHint: 1,
      selectedByDefault: true,
    },
  ],
  conflicts: [],
  txtSplitPreview: null,
  errors: [],
  warnings: [],
  ignoredSystemFilesCount: 0,
  totalFiles: 26,
  totalBytes: 5120,
  canCommit: true,
  ...overrides,
});

const GuardProbe = () => {
  useUploadBeforeUnloadGuard();
  return null;
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadDialogStore.getState().close();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadDialogStore.getState().close();
  vi.restoreAllMocks();
});

const createStubUploadPlan = (overrides: Partial<ChapterUploadPlan> = {}): ChapterUploadPlan => ({
  workId: 12,
  autoPublish: false,
  publishWork: false,
  chapters: [],
  ...overrides,
});

describe('UploadPreFlightDialog', () => {
  it('同步捕获拖放事件、展示范式摘要与噪音计数、支持反选并提交情景 2 直传与同步上架参数', async () => {
    const user = userEvent.setup();
    const inspectSpy = vi.spyOn(chapterImporter, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        ignoredSystemFilesCount: 3,
      }),
    );
    const stubPlan = createStubUploadPlan({ autoPublish: true, publishWork: true });
    const buildPlanSpy = vi.spyOn(chapterImporter, 'buildUploadPlan').mockReturnValueOnce(stubPlan);
    const enqueueSpy = vi
      .spyOn(uploadEngine, 'enqueueChapters')
      .mockResolvedValueOnce('job-direct-1');

    act(() => {
      useUploadDialogStore.getState().openForWork({
        id: 12,
        title: '晨星传',
        contentType: ContentType.Manga,
        status: PublishStatus.Draft,
      });
    });

    renderWithProviders(<UploadPreFlightDialog />);

    const dropzone = await screen.findByTestId('upload-dropzone');
    fireEvent.drop(dropzone, { dataTransfer: { items: [], files: [] } });
    // 验证 onDrop 同步触发 inspect（未在读 DataTransfer 前插入异步等待）
    expect(inspectSpy).toHaveBeenCalledTimes(1);
    expect(inspectSpy.mock.calls[0]?.[1]).toEqual({
      mode: 'work',
      workId: 12,
      contentType: ContentType.Manga,
      replaceChapterId: undefined,
      replaceChapterTitle: undefined,
    });

    expect(await screen.findByTestId('preflight-summary')).toBeTruthy();
    expect(screen.getByText('多话漫画')).toBeTruthy();
    expect(screen.getByText('已静默过滤 3 个系统噪音文件')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: '选择章节 第二话' }));
    await user.click(screen.getByRole('checkbox', { name: '入库后立即发布章节' }));
    expect(screen.getByRole('checkbox', { name: '同时点亮上架《晨星传》' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '开始上传' }));
    await waitFor(() => {
      expect(buildPlanSpy).toHaveBeenCalledWith('insp-1', {
        selectedItemIds: ['item-1'],
        conflictResolution: undefined,
        txtSplitRegex: undefined,
        autoPublish: true,
        publishWork: true,
      });
      expect(enqueueSpy).toHaveBeenCalledWith(stubPlan);
    });
    expect(useUploadDialogStore.getState().isOpen).toBe(false);
    // 关闭时仅切 isOpen: false，保留 context 供退场动画自然完成。
    expect(useUploadDialogStore.getState().context?.workId).toBe(12);
  });

  it('单作上传始终直接入库且无尾页/暂存选项；替换已发布章节固定保持上线，小说单章替换隐藏文件夹按钮', async () => {
    const user = userEvent.setup();
    vi.spyOn(chapterImporter, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        items: [
          {
            itemId: 'item-direct',
            title: '第一话',
            rawSourceName: '01.zip',
            contentType: ContentType.Manga,
            fileCount: 10,
            totalBytes: 4096,
            sortHint: 0,
            selectedByDefault: true,
          },
        ],
      }),
    );
    const directPlan = createStubUploadPlan();
    const buildDirectPlanSpy = vi
      .spyOn(chapterImporter, 'buildUploadPlan')
      .mockReturnValueOnce(directPlan);
    const enqueueDirectSpy = vi
      .spyOn(uploadEngine, 'enqueueChapters')
      .mockResolvedValueOnce('job-direct-2');

    act(() => {
      useUploadDialogStore.getState().openForWork({
        id: 12,
        title: '晨星传',
        contentType: ContentType.Manga,
        status: PublishStatus.Draft,
      });
    });

    renderWithProviders(<UploadPreFlightDialog />);
    const fileInput = await screen.findByTestId('upload-file-input');
    const file = new File(['zip'], '01.zip', { type: 'application/zip' });
    await user.upload(fileInput, file);

    expect(await screen.findByTestId('preflight-delivery-options')).toBeTruthy();
    expect(screen.queryByText('疑似尾页 2')).toBeNull();
    expect(screen.queryByText('先传暂存再核对')).toBeNull();
    await user.click(screen.getByRole('button', { name: '开始上传' }));
    await waitFor(() => {
      expect(buildDirectPlanSpy).toHaveBeenCalledWith('insp-1', {
        selectedItemIds: ['item-direct'],
        conflictResolution: undefined,
        txtSplitRegex: undefined,
        autoPublish: false,
        publishWork: false,
      });
      expect(enqueueDirectSpy).toHaveBeenCalledWith(directPlan);
    });

    vi.spyOn(chapterImporter, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-replace',
        paradigm: 'NOVEL',
        items: [
          {
            itemId: 'item-rep',
            title: '第一章',
            rawSourceName: 'ch1.docx',
            contentType: ContentType.Novel,
            fileCount: 1,
            totalBytes: 2048,
            sortHint: 0,
            selectedByDefault: true,
          },
        ],
      }),
    );
    const replacePlan = createStubUploadPlan({ replaceChapterId: 99, autoPublish: true });
    const buildReplacePlanSpy = vi
      .spyOn(chapterImporter, 'buildUploadPlan')
      .mockReturnValueOnce(replacePlan);
    const enqueueReplaceSpy = vi
      .spyOn(uploadEngine, 'enqueueChapters')
      .mockResolvedValueOnce('job-rep-1');

    act(() => {
      useUploadDialogStore.getState().openForWork(
        {
          id: 12,
          title: '晨星传',
          contentType: ContentType.Novel,
          status: PublishStatus.Published,
        },
        { id: 99, title: '第一章', status: PublishStatus.Published },
      );
    });

    expect(await screen.findByTestId('preflight-replace-banner')).toBeTruthy();
    expect(screen.queryByTestId('upload-folder-input')).toBeNull();
    const docxFile = new File(['docx'], 'ch1.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    await user.upload(screen.getByTestId('upload-file-input'), docxFile);
    expect(await screen.findByText('目标章节已发布，替换入库后将同步保持线上可见。')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '开始上传' }));
    await waitFor(() => {
      expect(buildReplacePlanSpy).toHaveBeenCalledWith('insp-replace', {
        selectedItemIds: ['item-rep'],
        conflictResolution: undefined,
        txtSplitRegex: undefined,
        autoPublish: true,
        publishWork: false,
      });
      expect(enqueueReplaceSpy).toHaveBeenCalledWith(replacePlan);
    });
  });

  it('阻断错误与未重预/非法 TXT 正则均禁用提交；双格式冲突择一后解锁', async () => {
    const user = userEvent.setup();
    vi.spyOn(chapterImporter, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-err',
        errors: [
          { code: INSPECTION_ERROR_CODES.ZIP_NESTING_TOO_DEEP, message: '不支持嵌套压缩包' },
        ],
        canCommit: false,
      }),
    );

    act(() => {
      useUploadDialogStore.getState().openForWork({
        id: 15,
        title: '夜航记',
        contentType: ContentType.Novel,
        status: PublishStatus.Draft,
      });
    });

    renderWithProviders(<UploadPreFlightDialog />);
    const txtFile = new File(['text'], 'book.txt', { type: 'text/plain' });
    await user.upload(await screen.findByTestId('upload-file-input'), txtFile);
    expect(await screen.findByTestId('preflight-errors')).toBeTruthy();
    expect(screen.getByRole('button', { name: '开始上传' }).hasAttribute('disabled')).toBe(true);

    // 切换上下文到同作品重测冲突与 TXT 正则脏态阻断
    vi.spyOn(chapterImporter, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-novel',
        context: { mode: 'work', workId: 15, contentType: ContentType.Novel },
        paradigm: 'NOVEL',
        items: [
          {
            itemId: 'item-c1',
            title: '第一章',
            rawSourceName: 'ch1.docx',
            contentType: ContentType.Novel,
            fileCount: 1,
            totalBytes: 1024,
            sortHint: 0,
            conflictId: 'conf-1',
            selectedByDefault: true,
          },
        ],
        conflicts: [
          {
            conflictId: 'conf-1',
            itemId: 'item-c1',
            stem: 'ch1',
            title: '第一章',
            txtFileName: 'ch1.txt',
            txtSize: 512,
            docxFileName: 'ch1.docx',
            docxSize: 1024,
          },
        ],
        txtSplitPreview: {
          sourceFileName: 'book.txt',
          detectedEncoding: 'utf-16le',
          pattern: '^第\\d+章',
          isValidPattern: true,
          chapters: [
            { index: 0, title: '第1章 启程', charCount: 1200, previewText: '故事开始于晨雾之中' },
          ],
        },
      }),
    );
    const previewSpy = vi
      .spyOn(chapterImporter, 'previewTxtSplit')
      .mockResolvedValueOnce({
        sourceFileName: 'book.txt',
        detectedEncoding: 'utf-16le',
        pattern: '[bad',
        isValidPattern: false,
        patternError: '正则表达式语法错误',
        chapters: [],
      })
      .mockResolvedValueOnce({
        sourceFileName: 'book.txt',
        detectedEncoding: 'utf-16le',
        pattern: '',
        isValidPattern: true,
        chapters: [{ index: 0, title: 'book', charCount: 2400, previewText: '整本合并内容' }],
      });
    const novelPlan = createStubUploadPlan({ workId: 15 });
    const buildNovelPlanSpy = vi
      .spyOn(chapterImporter, 'buildUploadPlan')
      .mockReturnValueOnce(novelPlan);
    const enqueueNovelSpy = vi
      .spyOn(uploadEngine, 'enqueueChapters')
      .mockResolvedValueOnce('job-novel-1');

    await user.click(screen.getByRole('button', { name: '重新选择' }));
    await user.upload(await screen.findByTestId('upload-file-input'), txtFile);

    expect(await screen.findByTestId('preflight-conflicts')).toBeTruthy();
    expect(screen.getByTestId('preflight-txt-split').textContent).toContain('utf-16le');

    const submitButton = screen.getByRole('button', { name: '开始上传' });
    expect(submitButton.hasAttribute('disabled')).toBe(true);

    await user.click(screen.getByRole('button', { name: '全部保留 DOCX（含插图）' }));
    expect(submitButton.hasAttribute('disabled')).toBe(false);

    // 修改正则未点重新预览 -> 必须禁用提交防止静默提交未预览正则
    const regexInput = screen.getByLabelText('分章正则表达式');
    await user.clear(regexInput);
    await user.type(regexInput, '[[bad');
    expect(submitButton.hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByText('正则表达式已修改，请先点击「重新预览」确认分章结果后再提交。'),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '重新预览' }));
    expect(await screen.findByText('正则表达式语法错误')).toBeTruthy();
    expect(submitButton.hasAttribute('disabled')).toBe(true);

    await user.click(screen.getByRole('button', { name: '整本不分章' }));
    await waitFor(() => {
      expect(previewSpy).toHaveBeenLastCalledWith('insp-novel', '');
    });
    expect(await screen.findByText('整本合并内容')).toBeTruthy();

    expect(submitButton.hasAttribute('disabled')).toBe(false);
    await user.click(submitButton);
    await waitFor(() => {
      expect(buildNovelPlanSpy).toHaveBeenCalledWith('insp-novel', {
        selectedItemIds: ['item-c1'],
        conflictResolution: { perConflictId: { 'conf-1': 'docx' } },
        txtSplitRegex: '',
        autoPublish: false,
        publishWork: false,
      });
      expect(enqueueNovelSpy).toHaveBeenCalledWith(novelPlan);
    });
  });

  it('跨会话关闭再重开后，旧会话的慢 inspect 结算不会锁死或误解锁新会话', async () => {
    const user = userEvent.setup();
    const slowInspect = Promise.withResolvers<InspectionResult>();
    vi.spyOn(chapterImporter, 'inspect').mockImplementationOnce(() => slowInspect.promise);

    act(() => {
      useUploadDialogStore.getState().openForWork({
        id: 12,
        title: '作品A',
        contentType: ContentType.Manga,
        status: PublishStatus.Draft,
      });
    });
    renderWithProviders(<UploadPreFlightDialog />);

    const file = new File(['zip'], 'a.zip', { type: 'application/zip' });
    await user.upload(await screen.findByTestId('upload-file-input'), file);
    expect(screen.getByText('正在秒级扫描文件结构…')).toBeTruthy();

    // 外部强制关闭（如会话失效），再打开新会话
    act(() => {
      useUploadDialogStore.getState().close();
      useUploadDialogStore.getState().openForWork({
        id: 99,
        title: '作品B',
        contentType: ContentType.Manga,
        status: PublishStatus.Draft,
      });
    });

    expect(await screen.findByText('上传章节 · 作品B')).toBeTruthy();
    expect(screen.getByRole('button', { name: '选择文件' }).hasAttribute('disabled')).toBe(false);

    // 旧会话 inspect 晚到结算，不得污染新会话
    await act(async () => {
      slowInspect.resolve(createBaseInspection());
      await slowInspect.promise;
    });
    expect(screen.queryByTestId('preflight-summary')).toBeNull();
  });
});

describe('UploadCapsule & useUploadBeforeUnloadGuard', () => {
  it('展示运行、暂停、完成与失败态，支持 Popover 控制与危险取消确认，且无 OPFS/续传横幅', async () => {
    const user = userEvent.setup();
    let currentSnapshot = createEmptySnapshot();
    vi.spyOn(uploadSnapshotModule, 'useUploadSnapshot').mockImplementation(() => currentSnapshot);
    const controlSpy = vi.spyOn(uploadEngine, 'control').mockResolvedValue();

    const { rerender } = renderWithProviders(<UploadCapsule />);

    const capsule = screen.getByTestId('upload-capsule');
    expect(capsule.getAttribute('data-mode')).toBe('idle');
    expect(capsule.textContent).toContain('上传队列');

    const runningJob = createJobSnapshot({
      jobId: 'job-run',
      progressPercent: 45,
      capabilities: {
        canPause: true,
        canResume: false,
        canRetry: false,
        canCancel: true,
        canDismiss: false,
      },
    });
    currentSnapshot = createEmptySnapshot({
      capsule: {
        mode: 'active',
        focusJobId: 'job-run',
        activePhase: 'uploading',
        progressPercent: 45,
        completedUnits: 1,
        totalUnits: 2,
        queuedCount: 1,
        failedJobCount: 0,
        completedJobCount: 0,
        totalJobCount: 1,
      },
      jobs: [runningJob],
      activeJobs: [runningJob],
      hasActiveUploads: true,
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <UploadCapsule />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );

    expect(capsule.getAttribute('data-mode')).toBe('active');
    expect(capsule.textContent).toContain('45%');
    expect(capsule.textContent).toContain('+1 排队');

    await user.click(capsule);
    const popover = await screen.findByTestId('upload-queue-popover');
    expect(popover.textContent).toContain('晨星传-合集.zip');
    expect(popover.textContent).not.toContain('OPFS');
    expect(screen.queryByTestId('upload-restore-banner')).toBeNull();

    await user.click(screen.getByRole('button', { name: '暂停' }));
    expect(controlSpy).toHaveBeenCalledWith('job-run', 'pause');

    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(await screen.findByText('取消当前上传任务？')).toBeTruthy();
    expect(
      screen.getByText('将中止未完成的上传，未提交的文件将由系统自动清理，已入库章节不受影响。'),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认取消' }));
    await waitFor(() => {
      expect(controlSpy).toHaveBeenCalledWith('job-run', 'cancel');
    });

    // 暂停态：显示「已暂停 1 项」并支持原地继续
    const pausedJob = createJobSnapshot({
      jobId: 'job-paused',
      status: 'paused',
      capabilities: {
        canPause: false,
        canResume: true,
        canRetry: false,
        canCancel: true,
        canDismiss: false,
      },
    });
    currentSnapshot = createEmptySnapshot({
      capsule: {
        mode: 'attention',
        focusJobId: 'job-paused',
        activePhase: null,
        progressPercent: 50,
        completedUnits: 1,
        totalUnits: 2,
        queuedCount: 0,
        failedJobCount: 0,
        completedJobCount: 0,
        totalJobCount: 1,
      },
      jobs: [pausedJob],
      hasActiveUploads: true,
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <UploadCapsule />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );
    expect(capsule.textContent).toContain('已暂停 1 项');
    await user.click(screen.getByRole('button', { name: '继续' }));
    expect(controlSpy).toHaveBeenCalledWith('job-paused', 'resume');

    // 已完成态
    const completedJob = createJobSnapshot({
      jobId: 'job-done',
      status: 'completed',
      progressPercent: 100,
      completedUnits: 2,
      totalUnits: 2,
      capabilities: {
        canPause: false,
        canResume: false,
        canRetry: false,
        canCancel: false,
        canDismiss: true,
      },
    });
    currentSnapshot = createEmptySnapshot({
      capsule: {
        mode: 'attention',
        focusJobId: 'job-done',
        activePhase: null,
        progressPercent: 100,
        completedUnits: 2,
        totalUnits: 2,
        queuedCount: 0,
        failedJobCount: 0,
        completedJobCount: 1,
        totalJobCount: 1,
      },
      jobs: [completedJob],
      completedJobs: [completedJob],
      hasActiveUploads: false,
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <UploadCapsule />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );
    expect(capsule.textContent).toContain('已完成 2 话');

    // 失败态
    const failedJob = createJobSnapshot({
      jobId: 'job-failed',
      status: 'partial-failed',
      failedUnits: 1,
      units: [
        {
          unitClientId: 'u-1',
          resourceId: 51,
          originalProductId: null,
          title: '第二话',
          contentType: ContentType.Manga,
          sortHint: 1,
          status: 'failed',
          progressPercent: 0,
          totalBytes: 500,
          uploadedBytes: 0,
          totalFiles: 5,
          uploadedFiles: 0,
          chapterId: null,
          pageCount: null,
          wordCount: null,
          published: false,
          error: '网络连接中断',
          capabilities: { canRetry: true, canCancel: false },
        },
      ],
      capabilities: {
        canPause: false,
        canResume: false,
        canRetry: true,
        canCancel: false,
        canDismiss: true,
      },
    });
    currentSnapshot = createEmptySnapshot({
      capsule: {
        mode: 'attention',
        focusJobId: 'job-failed',
        activePhase: null,
        progressPercent: 50,
        completedUnits: 1,
        totalUnits: 2,
        queuedCount: 0,
        failedJobCount: 1,
        completedJobCount: 0,
        totalJobCount: 1,
      },
      jobs: [failedJob],
      failedJobs: [failedJob],
      hasActiveUploads: false,
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <UploadCapsule />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );

    expect(capsule.textContent).toContain('有失败项');
    expect(screen.getByText('第二话：网络连接中断')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(controlSpy).toHaveBeenCalledWith('job-failed', 'retry');
    await user.click(screen.getByRole('button', { name: '移除' }));
    expect(controlSpy).toHaveBeenCalledWith('job-failed', 'dismiss');
  });

  it('useUploadBeforeUnloadGuard 严格随 hasActiveUploads 开关 beforeunload 拦截', () => {
    let active = false;
    vi.spyOn(uploadSnapshotModule, 'useUploadSnapshot').mockImplementation(() =>
      createEmptySnapshot({ hasActiveUploads: active }),
    );

    const { rerender } = render(<GuardProbe />);
    const idleEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(idleEvent);
    expect(idleEvent.defaultPrevented).toBe(false);

    active = true;
    rerender(<GuardProbe />);
    const activeEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(activeEvent);
    expect(activeEvent.defaultPrevented).toBe(true);

    active = false;
    rerender(<GuardProbe />);
    const finishedEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(finishedEvent);
    expect(finishedEvent.defaultPrevented).toBe(false);
  });
});
