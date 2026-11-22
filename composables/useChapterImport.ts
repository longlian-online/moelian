import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue';
import { z } from 'zod';

import { NovelIndexSchema } from '~/shared/dto/admin/upload';
import type { UploadBatchView } from '~/shared/dto/admin/upload';
import type { ApiResponse } from '~/shared/types/api';
import type {
  ImportContentType,
  ImportSource,
  PreparedImportChapter,
  WorkerResponse,
} from '~/shared/types/upload-worker';
import { acceptsUploadFile } from '~/utils/upload/drop';
import {
  digestBlob,
  mangaTargetName,
  matchResumeFiles,
  naturalFileOrder,
  retryUpload,
  runConcurrent,
  validateImportChapters,
} from '~/utils/upload/import';
import { parseNovelHtml } from '~/utils/upload/novel';
import { uploadWithProgress } from '~/utils/upload/transfer';

const fileRecord = z.object({
  name: z.string(),
  size: z.number(),
  hash: z.string(),
  sourceName: z.string(),
  sourceHash: z.string(),
  original: z.boolean().optional(),
});
const recoverySchema = z.object({
  requestId: z.string(),
  batchId: z.string().nullable(),
  contentType: z.enum(['Manga', 'Novel']),
  chapters: z.array(
    z.object({
      clientId: z.string(),
      chapterId: z.number().int().positive().optional(),
      title: z.string(),
      sourceName: z.string(),
      sourceHash: z.string(),
      files: z.array(fileRecord),
    }),
  ),
});
type RecoveryRecord = z.infer<typeof recoverySchema>;
interface FileStatus {
  state: 'Pending' | 'Uploading' | 'Uploaded' | 'Failed';
  error?: string;
  progress?: number;
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试');
const WEBP_EXT_REGEX = /\.webp$/;
const DOCX_EXT_REGEX = /\.docx$/i;
const FILE_EXT_REGEX = /\.[^.]+$/;

const api = async <T>(
  url: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> => {
  const response = await $fetch<ApiResponse<T>>(url, {
    method,
    body,
    signal,
  });
  signal?.throwIfAborted();
  if (response.code !== 0 || response.data === undefined)
    throw Error(response.message || '请求失败');
  return response.data;
};

/** 管理章节预处理、COS 直传、确认与断点恢复。 */
export const useChapterImport = (
  workId: number,
  contentType: ImportContentType,
  target?: { id: number; title: string },
) => {
  const chapters = ref<Array<PreparedImportChapter>>([]);
  const sources = shallowRef<Array<ImportSource>>([]);
  const busy = ref(false),
    phase = ref('等待选择文件'),
    error = ref(''),
    progress = ref(0),
    total = ref(0),
    prepared = ref(false);
  const recovery = ref<RecoveryRecord | null>(null);
  const fileStates = reactive<Record<string, FileStatus>>({});
  const storageKey = `moelian:chapter-import:${workId}:${contentType}${target ? `:chapter:${target.id}` : ''}`;
  let worker: Worker | null = null,
    controller: AbortController | null = null,
    disposed = false;
  let operation = 0;
  let resolveProcessing: (() => void) | null = null;
  const processingDone = () => {
    resolveProcessing?.();
    resolveProcessing = null;
  };
  const locked = computed(() => recovery.value !== null);
  const filesFor = (chapter: PreparedImportChapter) =>
    chapter.files.map((file, index) => {
      if (contentType === 'Novel') return { ...file, name: file.sourceName };
      const rawExt = file.sourceName.split('.').pop()?.toLowerCase();
      const extension = file.original && rawExt && rawExt.length > 0 ? rawExt : 'webp';
      return {
        ...file,
        name: mangaTargetName(index).replace(WEBP_EXT_REGEX, `.${extension}`),
      };
    });
  const canUpload = computed(
    () =>
      prepared.value &&
      chapters.value.length > 0 &&
      chapters.value.every((c) => !c.error && c.files.length > 0 && c.files.every((f) => !f.error)),
  );
  const completedCount = computed(() => chapters.value.filter((c) => c.completed).length);
  const uploadedCount = computed(
    () => Object.values(fileStates).filter((s) => s.state === 'Uploaded').length,
  );
  const outputCount = computed(() => chapters.value.reduce((n, c) => n + c.files.length, 0));
  const persist = (record: RecoveryRecord) => {
    localStorage.setItem(storageKey, JSON.stringify(record));
    recovery.value = record;
  };
  const clearRecovery = () => {
    localStorage.removeItem(storageKey);
    recovery.value = null;
  };
  onMounted(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) recovery.value = recoverySchema.parse(JSON.parse(stored));
    } catch {
      error.value = '本地恢复记录无法读取，可放弃恢复后重新导入。';
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // 浏览器禁止访问本地存储时，仍可继续使用当前页面。
      }
    }
  });
  /** 停止本地任务并使旧回调失效，保留服务端批次供继续上传。 */
  const cancel = () => {
    operation++;
    worker?.terminate();
    worker = null;
    resolveProcessing?.();
    resolveProcessing = null;
    controller?.abort();
    controller = null;
    busy.value = false;
    phase.value = '已取消，可重新处理或重试上传';
    for (const state of Object.values(fileStates))
      if (state.state === 'Uploading') state.state = 'Pending';
  };
  onBeforeUnmount(() => {
    disposed = true;
    cancel();
  });
  /** 放弃恢复时先取消服务端批次，释放未确认章节的标题预留。 */
  const discard = async () => {
    cancel();
    const saved = recovery.value;
    if (saved) {
      busy.value = true;
      try {
        await api('/api/admin/upload-batches/cancel', 'POST', {
          workId,
          requestId: saved.requestId,
        });
      } catch (err) {
        error.value = messageOf(err);
        busy.value = false;
        return;
      }
      busy.value = false;
    }
    clearRecovery();
    chapters.value = [];
    sources.value = [];
    prepared.value = false;
    Object.keys(fileStates).forEach((key) => Reflect.deleteProperty(fileStates, key));
    phase.value = '等待选择文件';
    error.value = '';
  };
  /** 用重新选择的文件重建已确认的清单，沿用原章节标题和页序。 */
  const restoreOrder = () => {
    const saved = recovery.value;
    if (!saved) return;
    const pool = [...chapters.value];
    const ordered: Array<PreparedImportChapter> = [];
    for (const old of saved.chapters) {
      const current = pool.find(
        (c) => c.sourceName === old.sourceName && c.sourceHash === old.sourceHash,
      );
      if (!current) throw Error('重新选择的文档与原批次不匹配');
      const files = old.files.map((f) => {
        const actual = current.files.find(
          (value) => value.sourceName === f.sourceName && value.sourceHash === f.sourceHash,
        );
        if (!actual) throw Error('重新选择的图片与原批次不匹配');
        return actual;
      });
      matchResumeFiles(
        old.files,
        files.map((file, i) => ({
          name: old.files[i]?.name ?? '',
          size: file.blob.size,
          hash: file.hash,
        })),
      );
      // Restore only the confirmed subset; removed preview pages need not be uploaded.
      ordered.push({ ...current, clientId: old.clientId, title: old.title, files });
    }
    chapters.value = ordered;
  };
  const prepare = async (
    selected: Array<ImportSource>,
    restore = true,
    preserveList = false,
    originalSources: Array<string> = [],
  ): Promise<Array<PreparedImportChapter> | undefined> => {
    if (busy.value) return undefined;
    if (target && contentType === 'Novel' && selected.length !== 1) {
      error.value = '替换已有小说章节时请选择一个DOCX';
      return undefined;
    }
    if (!selected.length) {
      error.value = '请选择文件';
      return undefined;
    }
    if (new Set(selected.map((s) => s.name)).size !== selected.length) {
      error.value = '选择的文件存在重名，请使用文件夹或移除重复文件';
      return undefined;
    }
    if (selected.some((s) => s.file.size > 512 * 1024 * 1024)) {
      error.value = '单个输入文件不能超过512MB，请拆分章节';
      return undefined;
    }
    const operationId = ++operation;
    const processingSources = selected.toSorted((a, b) => naturalFileOrder(a.name, b.name));
    if (!preserveList) sources.value = processingSources;
    const output = preserveList ? ref<Array<PreparedImportChapter>>([]) : chapters;
    const chapterBySource = new Map<string, string>();
    output.value = [];
    if (contentType === 'Manga') {
      const roots = new Set(processingSources.map(({ name }) => name.split('/')[0]));
      const singleFolder = roots.size === 1;
      const groups = new Set<string>();
      for (const { name } of processingSources) {
        const folders = name.split('/').slice(0, -1);
        const group =
          preserveList || target || recovery.value?.chapters.every((chapter) => !chapter.sourceName)
            ? ''
            : folders.slice(0, singleFolder ? 2 : 1).join('/');
        chapterBySource.set(name, group);
        groups.add(group);
      }
      output.value = [...groups].toSorted(naturalFileOrder).map((sourceName) => {
        const fallbackTitle = sourceName.split('/').pop()?.slice(0, 128);
        return {
          clientId: crypto.randomUUID(),
          title:
            target?.title && target.title.length > 0
              ? target.title
              : fallbackTitle && fallbackTitle.length > 0
                ? fallbackTitle
                : '',
          sourceName,
          sourceHash: '',
          files: [],
        };
      });
    }
    if (!preserveList)
      Object.keys(fileStates).forEach((key) => Reflect.deleteProperty(fileStates, key));
    busy.value = true;
    prepared.value = false;
    error.value = '';
    phase.value = '正在读取文件';
    progress.value = 0;
    total.value = 0;
    try {
      worker = new Worker(new URL('../workers/chapter-upload.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      busy.value = false;
      error.value = '无法启动后台处理，请使用新版浏览器';
      return undefined;
    }
    const finished = new Promise<void>((resolve) => {
      resolveProcessing = resolve;
    });
    let queue = Promise.resolve();
    const handleWorkerMessage = async (data: WorkerResponse) => {
      if (disposed || !worker || operationId !== operation) return;
      if (data.type === 'progress') {
        phase.value = data.message;
        progress.value = data.done;
        total.value = data.total;
      } else if (data.type === 'manga-item') {
        const group = chapterBySource.get(data.file.sourceName);
        output.value.find((chapter) => chapter.sourceName === group)?.files.push(data.file);
      } else if (data.type === 'novel-item') {
        const fallbackTitle = data.sourceName.split('/').pop()?.replace(DOCX_EXT_REGEX, '');
        const chapter: PreparedImportChapter = {
          clientId: crypto.randomUUID(),
          title:
            target?.title && target.title.length > 0
              ? target.title
              : fallbackTitle && fallbackTitle.length > 0
                ? fallbackTitle
                : '',
          sourceName: data.sourceName,
          sourceHash: data.sourceHash,
          files: [],
          error: data.error,
        };
        if (!chapter.error)
          try {
            const index = parseNovelHtml(
              data.html,
              new Set(data.images.map((image) => image.name.replace(FILE_EXT_REGEX, ''))),
            );
            NovelIndexSchema.parse(index);
            const imageFiles = await Promise.all(
              data.images.map(async (image) => ({
                sourceName: image.name,
                blob: image.blob,
                hash: await digestBlob(image.blob),
                sourceHash: data.sourceHash,
              })),
            );
            chapter.files.push(...imageFiles);
            const blob = new Blob([JSON.stringify(index)], {
              type: 'application/json',
            });
            chapter.files.unshift({
              sourceName: 'index.json',
              blob,
              hash: await digestBlob(blob),
              sourceHash: data.sourceHash,
            });
          } catch (err) {
            chapter.error = messageOf(err);
          }
        if (operationId === operation) output.value.push(chapter);
      } else if (data.type === 'error') {
        error.value = data.message;
        worker.terminate();
        worker = null;
        busy.value = false;
        phase.value = '处理失败';
        processingDone();
      } else {
        worker.terminate();
        worker = null;
        progress.value = total.value;
        if (preserveList) {
          processingDone();
          return;
        }
        busy.value = false;
        if (output.value.some((c) => Boolean(c.error) || c.files.some((f) => Boolean(f.error)))) {
          phase.value = '部分文件处理失败，请重试失败项';
          processingDone();
          return;
        }
        if (restore) restoreOrder();
        prepared.value = true;
        phase.value = '处理完成，请检查标题和顺序后上传';
        processingDone();
      }
    };
    worker.addEventListener('error', () => {
      if (operationId !== operation) return;
      error.value = '后台文件处理失败，请检查文件或更换浏览器';
      cancel();
    });
    worker.addEventListener('message', ({ data }: MessageEvent<WorkerResponse>) => {
      queue = queue
        .then(() => handleWorkerMessage(data))
        .catch((err) => {
          if (operationId !== operation) return;
          error.value = messageOf(err);
          worker?.terminate();
          worker = null;
          busy.value = false;
          phase.value = '处理失败';
          processingDone();
        });
    });
    try {
      // 选择列表来自 Vue ref；只把普通对象和原生 File 传入 Worker。
      const payload = {
        type: contentType === 'Manga' ? 'manga' : 'novel',
        originalSources: [
          ...originalSources,
          ...(recovery.value?.chapters.flatMap((chapter) =>
            chapter.files.filter((file) => file.original).map((file) => file.sourceName),
          ) ?? []),
        ],
        sources: processingSources.map((source) => ({
          name: source.name,
          file: source.file,
        })),
      };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage 仅支持 transfer 参数，无 targetOrigin
      worker.postMessage(payload);
    } catch (err) {
      error.value = messageOf(err);
      cancel();
    }

    await finished;
    return preserveList ? output.value : undefined;
  };
  /** 只重跑失败项，按原位置合并结果以保留手动页序。 */
  const retryProcessing = async (sourceName?: string) => {
    if (busy.value) return;
    const input = sources.value;
    const processingId = operation + 1;
    if (contentType === 'Novel') {
      const failed = new Set(
        chapters.value
          .filter((c) => c.error && (!sourceName || c.sourceName === sourceName))
          .map((c) => c.sourceName),
      );
      if (!failed.size) return;
      const original = [...chapters.value];
      const outputs = await prepare(
        input.filter((source) => failed.has(source.name)),
        false,
        true,
      );
      if (disposed || operation !== processingId) return;

      const mergedChapters: Array<PreparedImportChapter> = [];
      for (const chapter of original) {
        if (failed.has(chapter.sourceName)) {
          mergedChapters.push({
            ...(outputs?.find((result) => result.sourceName === chapter.sourceName) ?? chapter),
            title: chapter.title,
            clientId: chapter.clientId,
          });
        } else {
          mergedChapters.push(chapter);
        }
      }
      chapters.value = mergedChapters;
      sources.value = input;
    } else {
      const failed = chapters.value
        .flatMap((chapter) => chapter.files)
        .filter((f) => f.error && (!sourceName || f.sourceName === sourceName));
      if (!failed.length) return;
      const processed = await prepare(
        failed.map((f) => {
          const baseName = f.sourceName.split('/').pop();
          return {
            name: f.sourceName,
            file: new File([f.blob], baseName && baseName.length > 0 ? baseName : f.sourceName, {
              type: f.blob.type,
            }),
          };
        }),
        false,
        true,
        failed.filter((file) => file.original).map((file) => file.sourceName),
      );
      if (disposed || operation !== processingId) return;
      const outputs = processed?.[0]?.files ?? [];
      chapters.value = chapters.value.map((chapter) => ({
        ...chapter,
        files: chapter.files.map((f) =>
          f.error ? (outputs.find((n) => n.sourceName === f.sourceName) ?? f) : f,
        ),
      }));
      sources.value = input;
    }
    prepared.value = chapters.value.every(
      (c) => !c.error && c.files.length > 0 && c.files.every((f) => !f.error),
    );
    if (prepared.value) {
      try {
        restoreOrder();
        phase.value = '处理完成，请检查标题和顺序后上传';
      } catch (err) {
        prepared.value = false;
        error.value = messageOf(err);
      }
    } else {
      phase.value = '部分文件处理失败，请重试失败项';
    }
    busy.value = false;
  };
  /** 替换失败项时重建未完成清单，已确认章节保留原结果。 */
  const replaceSource = async (
    chapter: PreparedImportChapter,
    index: number | undefined,
    file: File,
    originalUpload = false,
  ) => {
    if (busy.value || chapter.completed || !chapters.value.includes(chapter)) return;
    if (file.size > (originalUpload ? 50 : 512) * 1024 * 1024) {
      error.value = originalUpload ? '原图不能超过50MB' : '单个输入文件不能超过512MB';
      return;
    }
    if (!acceptsUploadFile(file.name, contentType)) {
      error.value = '请选择支持的图片或DOCX文件';
      return;
    }
    const oldName =
      contentType === 'Manga' ? chapter.files[index ?? -1]?.sourceName : chapter.sourceName;
    if (!oldName) return;
    const parent = oldName.includes('/') ? oldName.slice(0, oldName.lastIndexOf('/') + 1) : '';
    const name = parent + file.name;
    if (sources.value.some((source) => source.name === name && source.name !== oldName)) {
      error.value = '替换文件与现有文件重名，请先修改文件名';
      return;
    }
    const original = [...chapters.value];
    const originalSources = sources.value;
    const oldStates = { ...fileStates };
    const saved = recovery.value;
    error.value = '';
    if (saved) {
      busy.value = true;
      try {
        if (saved.batchId) {
          const remote = await api<UploadBatchView>(`/api/admin/upload-batches/${saved.batchId}`);
          if (
            remote.chapters.some(
              (item) => item.clientId === chapter.clientId && item.chapterId !== null,
            )
          )
            throw new Error('该章节已确认成功，请从章节列表替换内容');
          for (const entry of remote.chapters) {
            const local = original.find((item) => item.clientId === entry.clientId);
            if (local && entry.chapterId !== null) {
              local.completed = true;
              local.chapterId = entry.chapterId;
            }
          }
        }
        await api('/api/admin/upload-batches/cancel', 'POST', {
          workId,
          requestId: saved.requestId,
        });
      } catch (err) {
        error.value = messageOf(err);
        return;
      } finally {
        busy.value = false;
      }
      if (disposed) return;
      clearRecovery();
    }
    const processingId = operation + 1;
    const processed = await prepare(
      [{ name, file }],
      false,
      true,
      originalUpload && contentType === 'Manga' ? [name] : [],
    );
    if (disposed || operation !== processingId) return;
    const output = processed?.[0];
    if (contentType === 'Manga') {
      const replacement = output?.files[0];
      chapters.value = original.map((item) =>
        item.clientId === chapter.clientId
          ? {
              ...chapter,
              uploadError: undefined,
              files: chapter.files.map((old, offset) =>
                offset === index
                  ? (replacement ?? {
                      ...old,
                      error: error.value || '替换文件处理失败，请重新选择',
                    })
                  : old,
              ),
            }
          : item,
      );
    } else {
      chapters.value = original.map((item) =>
        item.clientId === chapter.clientId
          ? {
              ...(output ?? chapter),
              title: chapter.title,
              clientId: chapter.clientId,
              uploadError: undefined,
              error:
                output?.error && output.error.length > 0
                  ? output.error
                  : output
                    ? undefined
                    : error.value.length > 0
                      ? error.value
                      : '替换文档处理失败，请重新选择',
            }
          : item,
      );
    }
    const updated = originalSources.map((source) =>
      source.name === oldName ? { name, file } : source,
    );
    if (!originalSources.some((source) => source.name === oldName)) updated.push({ name, file });
    sources.value = updated;
    // 旧批次临时签名对应旧清单；未确认章节在新批次中重新上传。
    Object.keys(fileStates).forEach((key) => Reflect.deleteProperty(fileStates, key));
    for (const item of original.filter((entry) => entry.completed)) {
      for (const [key, state] of Object.entries(oldStates))
        if (key.startsWith(`${item.clientId}:`)) fileStates[key] = state;
    }
    prepared.value = chapters.value.every(
      (item) => !item.error && item.files.length > 0 && item.files.every((entry) => !entry.error),
    );
    phase.value = prepared.value
      ? '文件已替换，请检查后确认上传'
      : '部分文件处理失败，请重新选择文件';
    busy.value = false;
  };

  const moveChapter = (index: number, delta: number) => {
    if (busy.value || locked.value) return;
    const other = index + delta;
    const current = chapters.value[index];
    const targetChapter = chapters.value[other];
    if (!current || !targetChapter) return;
    chapters.value[index] = targetChapter;
    chapters.value[other] = current;
  };
  const moveFile = (chapter: PreparedImportChapter, index: number, delta: number) => {
    if (busy.value || locked.value) return;
    const other = index + delta;
    const current = chapter.files[index];
    const targetFile = chapter.files[other];
    if (!current || !targetFile) return;
    chapter.files[index] = targetFile;
    chapter.files[other] = current;
  };
  /** 按章传输清单文件，传输完整后请求服务端确认。 */
  const runUpload = async (selection?: { chapterId: string; fileName?: string }) => {
    if (busy.value || !canUpload.value) return;
    const operationId = ++operation;
    try {
      validateImportChapters(
        chapters.value.map((chapter) => ({
          title: chapter.title,
          files: filesFor(chapter).map((f) => ({
            name: f.name,
            size: f.blob.size,
          })),
        })),
      );
      busy.value = true;
      error.value = '';
      phase.value = '正在创建或恢复上传批次';
      total.value = outputCount.value;
      progress.value = uploadedCount.value;
      controller = new AbortController();
      const signal = controller.signal;
      let saved = recovery.value;
      if (!saved) {
        saved = {
          requestId: crypto.randomUUID(),
          batchId: null,
          contentType,
          chapters: chapters.value
            .filter((chapter) => !chapter.completed)
            .map((chapter) => ({
              clientId: chapter.clientId,
              title: chapter.title.trim(),
              chapterId: target?.id,
              sourceName: chapter.sourceName,
              sourceHash: chapter.sourceHash,
              files: filesFor(chapter).map((f) => ({
                name: f.name,
                size: f.blob.size,
                hash: f.hash,
                sourceName: f.sourceName,
                sourceHash: f.sourceHash,
                original: f.original,
              })),
            })),
        };
        persist(saved);
      }
      if (!saved.batchId) {
        const result = await api<{ id: string }>(
          '/api/admin/upload-batches',
          'POST',
          {
            requestId: saved.requestId,
            workId,
            contentType,
            chapters: saved.chapters.map((c) => ({
              clientId: c.clientId,
              title: c.title,
              chapterId: c.chapterId,
              files: c.files.map((f) => ({ name: f.name, size: f.size })),
            })),
          },
          signal,
        );
        saved = { ...saved, batchId: result.id };
        persist(saved);
      }
      const batchId = saved.batchId;
      // 签名有效期 300 秒；记录签发（请求发出）时间而不是文件开始上传的时间，
      // 大章节排在后面的文件才能在签名过期前主动换新地址。
      let signedAt = Date.now();
      let batch = await api<UploadBatchView>(
        `/api/admin/upload-batches/${batchId}`,
        'GET',
        undefined,
        signal,
      );
      if (batch.status === 'Expired') throw Error('上传批次已过期，请放弃恢复后重新导入');
      const uploadChapter = async (
        chapter: PreparedImportChapter,
        currentBatch: UploadBatchView,
        currentSignedAt: number,
      ): Promise<{ batch: UploadBatchView; signedAt: number; stop: boolean }> => {
        signal.throwIfAborted();
        const remote = currentBatch.chapters.find((c) => c.clientId === chapter.clientId);
        if (!remote) throw Error('批次章节不匹配');
        if (remote.chapterId !== null) {
          chapter.completed = true;
          chapter.chapterId = remote.chapterId;
          for (const file of remote.files)
            fileStates[`${chapter.clientId}:${file.name}`] = {
              state: 'Uploaded',
            };
          progress.value = uploadedCount.value;
          return { batch: currentBatch, signedAt: currentSignedAt, stop: false };
        }
        chapter.uploadError = undefined;
        phase.value = `正在上传：${chapter.title}`;
        const local = filesFor(chapter);
        await runConcurrent(
          remote.files.filter(
            (file) => !selection?.fileName || selection.fileName === file.name || file.uploaded,
          ),
          3,
          async (file) => {
            signal.throwIfAborted();
            const key = `${chapter.clientId}:${file.name}`;
            if (file.uploaded) {
              fileStates[key] = { state: 'Uploaded', progress: 100 };
              progress.value = uploadedCount.value;
              return;
            }
            const input = local.find((f) => f.name === file.name && f.blob.size === file.size);
            if (!input || !file.url) {
              fileStates[key] = {
                state: 'Failed',
                error: '文件或上传地址不匹配',
              };
              return;
            }
            fileStates[key] = { state: 'Uploading' };
            try {
              let attempt = 0;
              let targetFile = file;
              let issuedAt = currentSignedAt;
              await retryUpload(async () => {
                if (attempt++ > 0 || Date.now() - issuedAt > 60_000) {
                  const requestedAt = Date.now();
                  const refreshed = await api<UploadBatchView>(
                    `/api/admin/upload-batches/${batchId}?chapter=${encodeURIComponent(chapter.clientId)}`,
                    'GET',
                    undefined,
                    signal,
                  );
                  const found = refreshed.chapters
                    .find((c) => c.clientId === chapter.clientId)
                    ?.files.find((f) => f.name === file.name && f.size === file.size);
                  if (!found) throw Error('批次文件不匹配');
                  targetFile = found;
                  issuedAt = requestedAt;
                }
                if (targetFile.uploaded) return;
                if (!targetFile.url) throw Error('上传地址已失效，请恢复批次');
                fileStates[key] = { state: 'Uploading', progress: 0 };
                await uploadWithProgress(targetFile.url, input.blob, signal, (percent) => {
                  if (!signal.aborted)
                    fileStates[key] = {
                      state: 'Uploading',
                      progress: percent,
                    };
                });
                signal.throwIfAborted();
              }, signal);
              fileStates[key] = { state: 'Uploaded', progress: 100 };
              progress.value = uploadedCount.value;
            } catch (err) {
              if (signal.aborted) throw err;
              fileStates[key] = {
                state: 'Failed',
                error: '文件上传失败，请重试',
              };
            }
          },
        );
        if (
          remote.files.some(
            (f) => fileStates[`${chapter.clientId}:${f.name}`]?.state !== 'Uploaded',
          )
        ) {
          chapter.uploadError = '存在上传失败文件，点击重试上传';
          return { batch: currentBatch, signedAt: currentSignedAt, stop: false };
        }
        if (contentType === 'Manga' && chapters.value.find((item) => !item.completed) !== chapter)
          return { batch: currentBatch, signedAt: currentSignedAt, stop: true };
        phase.value = `正在校验：${chapter.title}`;
        try {
          const result = await api<{ chapterId: number }>(
            `/api/admin/upload-batches/${batchId}/chapters/${chapter.clientId}/complete`,
            'POST',
            {},
            signal,
          );
          chapter.completed = true;
          chapter.chapterId = result.chapterId;
        } catch (err) {
          if (signal.aborted) throw err;
          chapter.uploadError = messageOf(err);
        }
        // Refresh signatures for later chapters so long imports do not use expired URLs.
        const requestedAt = Date.now();
        const refreshedBatch = await api<UploadBatchView>(
          `/api/admin/upload-batches/${batchId}`,
          'GET',
          undefined,
          signal,
        );
        return { batch: refreshedBatch, signedAt: requestedAt, stop: false };
      };
      for (const chapter of chapters.value) {
        if (chapter.completed) continue;
        if (selection && selection.chapterId !== chapter.clientId) continue;
        // oxlint-disable-next-line eslint/no-await-in-loop -- 章节需按序上传、确认并刷新后续批次临时签名
        const next = await uploadChapter(chapter, batch, signedAt);
        batch = next.batch;
        signedAt = next.signedAt;
        if (next.stop) break;
      }
      if (chapters.value.every((c) => c.completed)) {
        clearRecovery();
        phase.value = '全部章节上传并校验完成，可返回列表发布';
      } else phase.value = '部分章节尚未完成，点击重试上传仅补传失败项';
    } catch (err) {
      if (operationId === operation) error.value = messageOf(err);
    } finally {
      if (operationId === operation) {
        busy.value = false;
        controller = null;
      }
    }
  };
  const upload = () => runUpload();
  const retryUploadFile = async (chapter: PreparedImportChapter, index?: number) => {
    if (
      index !== undefined &&
      (!Number.isInteger(index) || index < 0 || index >= chapter.files.length)
    )
      return;
    await runUpload({
      chapterId: chapter.clientId,
      fileName: index === undefined ? undefined : filesFor(chapter)[index]?.name,
    });
  };

  return {
    chapters,
    sources,
    busy,
    phase,
    error,
    progress,
    total,
    prepared,
    recovery,
    locked,
    canUpload,
    completedCount,
    uploadedCount,
    outputCount,
    fileStates,
    filesFor,
    prepare,
    retryProcessing,
    replaceSource,
    retryUploadFile,
    upload,
    cancel,
    discard,
    moveChapter,
    moveFile,
  };
};
