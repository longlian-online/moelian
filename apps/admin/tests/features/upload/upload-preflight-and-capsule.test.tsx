import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import * as engineModule from '@/features/upload/engine';
import { uploadEngine } from '@/features/upload/engine';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import { UploadCapsule } from '@/features/upload/UploadCapsule';
import { UploadPreFlightDialog } from '@/features/upload/UploadPreFlightDialog';
import { useUploadBeforeUnloadGuard } from '@/features/upload/useUploadBeforeUnloadGuard';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import { INSPECTION_ERROR_CODES } from '@moelian/upload-engine/client';
import type {
  InspectionResult,
  UploadEngineSnapshot,
  UploadJobSnapshot,
} from '@moelian/upload-engine/client';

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
    restoredPendingCount: 0,
    completedJobCount: 0,
    totalJobCount: 0,
  },
  jobs: [],
  activeJobs: [],
  completedJobs: [],
  failedJobs: [],
  hasActiveUploads: false,
  opfsAvailable: true,
  restoredPendingCount: 0,
  ...overrides,
});

const createJobSnapshot = (overrides: Partial<UploadJobSnapshot> = {}): UploadJobSnapshot => ({
  jobId: 'job-1',
  mode: 'work',
  batchKey: null,
  sourceBundleName: '晨星传-合集.zip',
  workId: 12,
  replaceChapterId: null,
  autoPromote: true,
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
  restored: false,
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
  paradigm: 'B_MANGA_MULTI',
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
      flaggedTailPageCount: 0,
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
      flaggedTailPageCount: 0,
      selectedByDefault: true,
    },
  ],
  conflicts: [],
  txtSplitPreview: null,
  errors: [],
  warnings: [],
  ignoredSystemFilesCount: 0,
  flaggedTailPageCount: 0,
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

describe('UploadPreFlightDialog', () => {
  it('同步捕获拖放事件、展示范式摘要与噪音计数、支持反选并提交情景 2 直传与同步上架参数', async () => {
    const user = userEvent.setup();
    const inspectSpy = vi.spyOn(uploadEngine, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        ignoredSystemFilesCount: 3,
      }),
    );
    const commitSpy = vi.spyOn(uploadEngine, 'commit').mockResolvedValueOnce('job-direct-1');

    act(() => {
      useUploadDialogStore.getState().openForWork({
        workId: 12,
        workTitle: '晨星传',
        contentType: ContentType.Manga,
        workStatus: PublishStatus.Draft,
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
    expect(screen.getByText('范式 B · 多话漫画')).toBeTruthy();
    expect(screen.getByText('已静默过滤 3 个系统噪音文件')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: '选择章节 第二话' }));
    await user.click(screen.getByRole('checkbox', { name: '入库后立即发布章节' }));
    expect(screen.getByRole('checkbox', { name: '同时点亮上架《晨星传》' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '开始上传' }));
    await waitFor(() => {
      expect(commitSpy).toHaveBeenCalledWith('insp-1', {
        selectedItemIds: ['item-1'],
        conflictResolution: undefined,
        txtSplitRegex: undefined,
        autoPromote: true,
        autoPublish: true,
        publishWork: true,
      });
    });
    expect(useUploadDialogStore.getState().isOpen).toBe(false);
  });

  it('检测到疑似尾页默认切换「先传暂存再核对」，替换已发布章节固定保持上线，小说单章替换隐藏文件夹按钮', async () => {
    const user = userEvent.setup();
    vi.spyOn(uploadEngine, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        flaggedTailPageCount: 2,
        items: [
          {
            itemId: 'item-tail',
            title: '第一话',
            rawSourceName: '01.zip',
            contentType: ContentType.Manga,
            fileCount: 10,
            totalBytes: 4096,
            sortHint: 0,
            flaggedTailPageCount: 2,
            selectedByDefault: true,
          },
        ],
      }),
    );
    const commitSpy = vi.spyOn(uploadEngine, 'commit').mockResolvedValueOnce('job-stage-1');

    act(() => {
      useUploadDialogStore.getState().openForWork({
        workId: 12,
        workTitle: '晨星传',
        contentType: ContentType.Manga,
        workStatus: PublishStatus.Draft,
      });
    });

    renderWithProviders(<UploadPreFlightDialog />);
    const fileInput = await screen.findByTestId('upload-file-input');
    const file = new File(['zip'], '01.zip', { type: 'application/zip' });
    await user.upload(fileInput, file);

    expect(await screen.findByText('疑似尾页 2')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '开始上传' }));
    await waitFor(() => {
      expect(commitSpy).toHaveBeenCalledWith('insp-1', {
        selectedItemIds: ['item-tail'],
        conflictResolution: undefined,
        txtSplitRegex: undefined,
        autoPromote: false,
        autoPublish: false,
        publishWork: false,
      });
    });

    vi.spyOn(uploadEngine, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-replace',
        paradigm: 'D_NOVEL',
        items: [
          {
            itemId: 'item-rep',
            title: '第一章',
            rawSourceName: 'ch1.docx',
            contentType: ContentType.Novel,
            fileCount: 1,
            totalBytes: 2048,
            sortHint: 0,
            flaggedTailPageCount: 0,
            selectedByDefault: true,
          },
        ],
      }),
    );
    const replaceCommitSpy = vi.spyOn(uploadEngine, 'commit').mockResolvedValueOnce('job-rep-1');

    act(() => {
      useUploadDialogStore.getState().openForWork({
        workId: 12,
        workTitle: '晨星传',
        contentType: ContentType.Novel,
        workStatus: PublishStatus.Published,
        replaceChapter: { id: 99, title: '第一章', status: PublishStatus.Published },
      });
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
      expect(replaceCommitSpy).toHaveBeenCalledWith('insp-replace', {
        selectedItemIds: ['item-rep'],
        conflictResolution: undefined,
        txtSplitRegex: undefined,
        autoPromote: true,
        autoPublish: true,
        publishWork: false,
      });
    });
  });

  it('阻断错误与未重预/非法 TXT 正则均禁用提交；双格式冲突择一后解锁，inbox 模式隐藏情景 2 开关', async () => {
    const user = userEvent.setup();
    vi.spyOn(uploadEngine, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-err',
        errors: [
          { code: INSPECTION_ERROR_CODES.ZIP_NESTING_TOO_DEEP, message: '压缩包嵌套超过 2 层' },
        ],
        canCommit: false,
      }),
    );

    act(() => {
      useUploadDialogStore.getState().openForWork({
        workId: 15,
        workTitle: '夜航记',
        contentType: ContentType.Novel,
        workStatus: PublishStatus.Draft,
      });
    });

    renderWithProviders(<UploadPreFlightDialog />);
    const txtFile = new File(['text'], 'book.txt', { type: 'text/plain' });
    await user.upload(await screen.findByTestId('upload-file-input'), txtFile);
    expect(await screen.findByTestId('preflight-errors')).toBeTruthy();
    expect(screen.getByRole('button', { name: '开始上传' }).hasAttribute('disabled')).toBe(true);

    // 切换上下文到同作品重测冲突与 TXT 正则脏态阻断
    vi.spyOn(uploadEngine, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-novel',
        context: { mode: 'work', workId: 15, contentType: ContentType.Novel },
        paradigm: 'D_NOVEL',
        items: [
          {
            itemId: 'item-c1',
            title: '第一章',
            rawSourceName: 'ch1.docx',
            contentType: ContentType.Novel,
            fileCount: 1,
            totalBytes: 1024,
            sortHint: 0,
            flaggedTailPageCount: 0,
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
      .spyOn(uploadEngine, 'previewTxtSplit')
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
    const commitSpy = vi.spyOn(uploadEngine, 'commit').mockResolvedValueOnce('job-novel-1');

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
      expect(commitSpy).toHaveBeenCalledWith('insp-novel', {
        selectedItemIds: ['item-c1'],
        conflictResolution: { perConflictId: { 'conf-1': 'docx' } },
        txtSplitRegex: '',
        autoPromote: true,
        autoPublish: false,
        publishWork: false,
      });
    });

    vi.spyOn(uploadEngine, 'inspect').mockResolvedValueOnce(
      createBaseInspection({
        inspectionId: 'insp-inbox',
        context: { mode: 'inbox' },
        paradigm: 'A_BUNDLE',
      }),
    );
    act(() => {
      useUploadDialogStore.getState().openForInbox();
    });

    expect(await screen.findByText('上传发布包至暂存收稿台')).toBeTruthy();
    await user.upload(screen.getByTestId('upload-file-input'), txtFile);
    await screen.findByTestId('preflight-summary');
    expect(screen.queryByTestId('preflight-delivery-options')).toBeNull();
  });

  it('跨会话关闭再重开后，旧会话的慢 inspect 结算不会锁死或误解锁新会话', async () => {
    const user = userEvent.setup();
    const slowInspect = Promise.withResolvers<InspectionResult>();
    vi.spyOn(uploadEngine, 'inspect').mockImplementationOnce(() => slowInspect.promise);

    act(() => {
      useUploadDialogStore.getState().openForWork({
        workId: 12,
        workTitle: '作品A',
        contentType: ContentType.Manga,
        workStatus: PublishStatus.Draft,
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
        workId: 99,
        workTitle: '作品B',
        contentType: ContentType.Manga,
        workStatus: PublishStatus.Draft,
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
  it('严格区分手动暂停与刷新恢复待续传，支持 Popover 控制与危险取消确认，并展示已完成态', async () => {
    const user = userEvent.setup();
    let currentSnapshot = createEmptySnapshot();
    vi.spyOn(engineModule, 'useUploadSnapshot').mockImplementation(() => currentSnapshot);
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
        restoredPendingCount: 0,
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

    await user.click(screen.getByRole('button', { name: '暂停' }));
    expect(controlSpy).toHaveBeenCalledWith('job-run', 'pause');

    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(await screen.findByText('取消当前上传任务？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认取消' }));
    await waitFor(() => {
      expect(controlSpy).toHaveBeenCalledWith('job-run', 'cancel');
    });

    // 手动暂停态：显示「已暂停 1 项」，不展示刷新恢复待续传横幅
    const manuallyPausedJob = createJobSnapshot({
      jobId: 'job-paused',
      status: 'paused',
      restored: false,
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
        restoredPendingCount: 0,
        completedJobCount: 0,
        totalJobCount: 1,
      },
      jobs: [manuallyPausedJob],
      restoredPendingCount: 0,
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
    expect(screen.queryByTestId('upload-restore-banner')).toBeNull();

    // 刷新恢复待续传态：显示「待续传 1 项」与恢复横幅
    const restoredJob = createJobSnapshot({
      jobId: 'job-restored',
      status: 'paused',
      restored: true,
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
        focusJobId: 'job-restored',
        activePhase: null,
        progressPercent: 50,
        completedUnits: 1,
        totalUnits: 2,
        queuedCount: 0,
        failedJobCount: 0,
        restoredPendingCount: 1,
        completedJobCount: 0,
        totalJobCount: 1,
      },
      jobs: [restoredJob],
      restoredPendingCount: 1,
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

    expect(capsule.getAttribute('data-mode')).toBe('attention');
    expect(capsule.textContent).toContain('待续传 1 项');
    await user.click(screen.getByRole('button', { name: '全部继续上传' }));
    expect(controlSpy).toHaveBeenCalledWith('job-restored', 'resume');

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
        restoredPendingCount: 0,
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
          requestId: 'r-1',
          stagingUnitId: null,
          version: null,
          title: '第二话',
          contentType: ContentType.Manga,
          sortHint: 1,
          status: 'failed',
          progressPercent: 0,
          totalBytes: 500,
          uploadedBytes: 0,
          totalFiles: 5,
          uploadedFiles: 0,
          flaggedTailPageCount: 0,
          chapterId: null,
          pageCount: null,
          wordCount: null,
          published: false,
          needsReselect: false,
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
        restoredPendingCount: 0,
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
    vi.spyOn(engineModule, 'useUploadSnapshot').mockImplementation(() =>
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
