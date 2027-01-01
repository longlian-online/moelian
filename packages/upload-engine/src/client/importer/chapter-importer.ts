import { uuidv7 } from 'uuidv7';

import { ContentType, UPLOAD_LIMITS } from '@moelian/contracts/common';

import type { ChapterUploadPlan, ChapterUploadPlanItem } from '../types.ts';
import { collectInputFiles, validateInputFileMagic } from './input-collector.ts';
import { inspectMangaInput } from './inspect-manga.ts';
import { inspectNovelInput } from './inspect-novel.ts';
import type { InspectInputOutcome, InspectionSessionData } from './inspection-session.ts';
import { finalizeInspection } from './inspection-session.ts';
import { createInMemoryTxtChapterReader } from './lazy-readers.ts';
import { splitTxtWithRegex } from './txt-split.ts';
import type {
  ChapterImporter,
  CommitSelection,
  InspectionContext,
  InspectionResult,
  TxtSplitPreview,
  UploadInputSource,
} from './types.ts';
import { INSPECTION_ERROR_CODES } from './types.ts';

const MAX_INSPECTION_SESSIONS = 20;
const TEXT_ENCODER = new TextEncoder();

export const inspectUploadInput = async (
  inspectionId: string,
  input: UploadInputSource,
  context: InspectionContext,
): Promise<InspectInputOutcome> => {
  const collected = await collectInputFiles(input);
  const errors = [...collected.errors];
  const warnings = [...collected.warnings];

  if (collected.files.length === 0) {
    if (errors.length === 0) {
      errors.push({
        code: INSPECTION_ERROR_CODES.EMPTY_INPUT,
        message: '未选择任何有效文件',
      });
    }
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount: collected.ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const modality = context.contentType === ContentType.Manga ? 'manga' : 'novel';
  for (const rawFile of collected.files) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 依次魔数校验保持错误顺序确定性
    const magicIssue = await validateInputFileMagic(rawFile, modality);
    if (magicIssue !== null) {
      errors.push(magicIssue);
    }
  }
  if (errors.length > 0) {
    return finalizeInspection({
      inspectionId,
      context,
      paradigm: null,
      drafts: [],
      errors,
      warnings,
      ignoredSystemFilesCount: collected.ignoredSystemFilesCount,
      txtSplitPreview: null,
    });
  }

  const modalityInput = {
    inspectionId,
    files: collected.files,
    context,
    errors,
    warnings,
    initialIgnored: collected.ignoredSystemFilesCount,
  };
  return context.contentType === ContentType.Manga
    ? inspectMangaInput(modalityInput)
    : inspectNovelInput(modalityInput);
};

/**
 * 创建本地章节体检与分章导入器（与上传引擎内核解耦，随预检弹窗按需懒加载）。
 *
 * 负责将用户拖入或选择的原始文件、目录与压缩包体检并归一化为可交给 {@link UploadEngine.enqueueChapters}
 * 执行的惰性 {@link ChapterUploadPlan}：
 * - **惰性读取**：体检阶段仅读取文件头魔数与 ZIP 中央目录表，不提前把原图解压进内存；
 * - **三种输入范式**：自动识别多话漫画（`MANGA_MULTI`）、单话漫画（`MANGA_SINGLE`）与小说（`NOVEL`），拒绝嵌套套娃 ZIP、ZIP 炸弹与混杂层级；
 * - **小说专用处理**：支持中日多编码自动识别、单 `.txt` 正则分章实时预览，以及同名 `.txt` + `.docx` 双格式冲突显式裁决；
 * - **会话管理**：内部按先进先出最多保留 20 份体检会话，调用 `buildUploadPlan` 成功后自动消费并释放对应会话。
 *
 * @returns 独立的导入器实例；弹窗卸载时建议调用 `clear()` 释放缓存会话引用
 *
 * @example
 * ```ts
 * const importer = createChapterImporter();
 * const inspection = await importer.inspect(files, {
 *   workId: 12,
 *   contentType: ContentType.Manga,
 * });
 *
 * if (inspection.canCommit) {
 *   const plan = importer.buildUploadPlan(inspection.inspectionId, {
 *     selectedItemIds: inspection.items.map((item) => item.itemId),
 *     autoPublish: true,
 *   });
 *   await uploadEngine.enqueueChapters(plan);
 * }
 * ```
 */
export const createChapterImporter = (): ChapterImporter => {
  const sessions = new Map<string, InspectionSessionData>();

  const inspect = async (
    input: UploadInputSource,
    context: InspectionContext,
  ): Promise<InspectionResult> => {
    const inspectionId = uuidv7();
    const { result, session } = await inspectUploadInput(inspectionId, input, context);
    while (sessions.size >= MAX_INSPECTION_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      sessions.delete(oldestKey);
    }
    sessions.set(inspectionId, session);
    return result;
  };

  const previewTxtSplit = async (
    inspectionId: string,
    pattern: string,
  ): Promise<TxtSplitPreview> => {
    const session = sessions.get(inspectionId);
    if (session?.txtSplitSource === undefined) {
      throw new Error('当前体检会话不支持 TXT 正则分章预览');
    }
    const source = session.txtSplitSource;
    const outcome = splitTxtWithRegex(
      source.fullText,
      source.sourceFileName,
      source.detectedEncoding,
      pattern,
    );
    sessions.set(inspectionId, {
      ...session,
      txtSplitSource: {
        ...source,
        currentPattern: pattern,
      },
    });
    return outcome.preview;
  };

  const buildUploadPlan = (inspectionId: string, selection: CommitSelection): ChapterUploadPlan => {
    const session = sessions.get(inspectionId);
    if (session === undefined) {
      throw new Error('体检会话不存在或已提交');
    }
    if (!session.canCommit) {
      throw new Error('当前体检存在阻断错误，无法提交上传');
    }

    const uniqueSelectedIds = [...new Set(selection.selectedItemIds)];
    if (uniqueSelectedIds.length === 0) {
      throw new Error('请至少选择 1 个待上传章节');
    }

    const selectedEntries = uniqueSelectedIds.map((itemId) => {
      const entry = session.items.get(itemId);
      if (entry === undefined) {
        throw new Error(`未找到选中的章节项：${itemId}`);
      }
      return entry;
    });

    if (session.context.replaceChapterId !== undefined && selectedEntries.length !== 1) {
      throw new Error('单章替换模式仅允许提交 1 个章节');
    }

    const chapters: Array<ChapterUploadPlanItem> = [];
    const txtSource = session.txtSplitSource;
    const isLongTxtSplit =
      txtSource !== undefined &&
      selectedEntries.length === 1 &&
      selectedEntries[0]?.item.itemId === txtSource.itemId;

    if (isLongTxtSplit) {
      const effectivePattern = selection.txtSplitRegex ?? txtSource.currentPattern;
      const splitResult = splitTxtWithRegex(
        txtSource.fullText,
        txtSource.sourceFileName,
        txtSource.detectedEncoding,
        effectivePattern,
      );
      if (!splitResult.preview.isValidPattern) {
        throw new Error(`正则分章规则无效：${splitResult.preview.patternError ?? '语法错误'}`);
      }
      if (splitResult.chapters.length === 0) {
        throw new Error('未能从文本中切分出有效章节');
      }
      if (splitResult.chapters.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `正则切分章节数（${splitResult.chapters.length}）超过单次导入上限（${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT}）`,
        );
      }

      for (const chapter of splitResult.chapters) {
        chapters.push({
          title: chapter.title,
          contentType: ContentType.Novel,
          sortHint: chapter.index,
          totalBytes: TEXT_ENCODER.encode(chapter.text).byteLength,
          sourceReader: createInMemoryTxtChapterReader(chapter.title, chapter.text),
        });
      }
    } else {
      if (selectedEntries.length > UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT) {
        throw new Error(
          `选中章节数超过单次导入上限（最多 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 章）`,
        );
      }

      for (const entry of selectedEntries) {
        let resolvedReader = entry.reader;
        if (entry.conflictSources !== undefined) {
          const choice =
            selection.conflictResolution?.perConflictId?.[entry.conflictSources.conflictId] ??
            selection.conflictResolution?.global;
          if (choice === undefined) {
            throw new Error(
              `章节「${entry.item.title}」同时存在 .txt 与 .docx，提交前请明确选择保留格式`,
            );
          }
          resolvedReader =
            choice === 'txt' ? entry.conflictSources.txtReader : entry.conflictSources.docxReader;
        }

        chapters.push({
          title: entry.item.title,
          contentType: entry.item.contentType,
          sortHint: entry.item.sortHint,
          totalBytes: entry.item.totalBytes,
          sourceReader: resolvedReader,
        });
      }
    }

    sessions.delete(inspectionId);
    return {
      workId: session.context.workId,
      replaceChapterId: session.context.replaceChapterId,
      sourceBundleName: session.sourceBundleName,
      autoPublish: selection.autoPublish ?? false,
      publishWork: selection.publishWork ?? false,
      chapters,
    };
  };

  return {
    inspect,
    previewTxtSplit,
    buildUploadPlan,
    clear: () => {
      sessions.clear();
    },
  };
};
