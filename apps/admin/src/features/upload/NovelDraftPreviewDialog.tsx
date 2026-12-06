import { Button, Modal } from '@heroui/react';
import { BookText, ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';

import { countNovelWords, NOVEL_INDEX_FILENAME, NovelIndexSchema } from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';

import { findNovelImage } from './kernel/novel';
import type { PreparedImportChapter } from './types';

export interface NovelDraftPreviewDialogProps {
  readonly chapter: PreparedImportChapter | null;
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface KeyedNovelBlock {
  readonly id: string;
  readonly block: NovelIndexBlock;
}

interface ParsedDraftPreviewState {
  readonly key: string;
  readonly blocks: Array<KeyedNovelBlock>;
  readonly wordCount: number;
  readonly error: string | null;
}

const resolvePreviewHeading = (chapter: PreparedImportChapter | null): string => {
  const trimmedTitle = chapter?.title.trim();
  if (trimmedTitle !== undefined && trimmedTitle.length > 0) {
    return trimmedTitle;
  }
  const sourceName = chapter?.sourceName.trim();
  if (sourceName !== undefined && sourceName.length > 0) {
    return sourceName;
  }
  return '小说草稿预览';
};

export const NovelDraftPreviewDialog = ({
  chapter,
  isOpen,
  onOpenChange,
}: NovelDraftPreviewDialogProps) => {
  const [parsed, setParsed] = useState<ParsedDraftPreviewState | null>(null);
  const indexFile = chapter?.files.find((file) => file.sourceName === NOVEL_INDEX_FILENAME);
  const indexBlob = indexFile?.blob ?? null;
  const parseKey =
    chapter !== null && indexFile !== undefined ? `${chapter.clientId}:${indexFile.hash}` : '';

  useEffect(() => {
    if (!isOpen || indexBlob === null || parseKey.length === 0) {
      return undefined;
    }
    let cancelled = false;
    const loadDraft = async (): Promise<void> => {
      try {
        const text = await indexBlob.text();
        if (cancelled) {
          return;
        }
        const raw: unknown = JSON.parse(text);
        const rawBlocks = NovelIndexSchema.parse(raw);
        setParsed({
          key: parseKey,
          blocks: rawBlocks.map((block, seq) => ({ id: `${parseKey}:${seq}`, block })),
          wordCount: countNovelWords(rawBlocks),
          error: null,
        });
      } catch {
        if (!cancelled) {
          setParsed({
            key: parseKey,
            blocks: [],
            wordCount: 0,
            error: '无法读取小说正文索引，请重新解析该文档。',
          });
        }
      }
    };
    void loadDraft();
    return () => {
      cancelled = true;
    };
  }, [indexBlob, isOpen, parseKey]);

  const currentPreview = parsed?.key === parseKey ? parsed : null;
  const displayWordCount = currentPreview?.wordCount ?? chapter?.wordCount ?? null;

  return (
    <Modal.Backdrop
      isDismissable
      isOpen={isOpen && chapter !== null}
      variant="blur"
      onOpenChange={onOpenChange}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex max-h-[85dvh] flex-col
            sm:max-w-180
          "
        >
          <Modal.CloseTrigger />
          <Modal.Header className="flex items-start justify-between gap-3 border-b border-separator pb-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                <BookText aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </Modal.Icon>
              <div className="min-w-0">
                <Modal.Heading className="truncate">{resolvePreviewHeading(chapter)}</Modal.Heading>
                <p className="mt-0.5 text-xs text-muted tabular-nums">
                  {displayWordCount !== null
                    ? `共 ${displayWordCount.toLocaleString('zh-CN')} 字（按正文去空白 Unicode 字符计）`
                    : '正在统计字数…'}
                </p>
              </div>
            </div>
          </Modal.Header>

          <Modal.Body className="min-h-0 flex-1 overflow-y-auto py-4">
            {currentPreview?.error !== null && currentPreview?.error !== undefined ? (
              <p
                className="
                  rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger
                "
              >
                {currentPreview.error}
              </p>
            ) : currentPreview === null ? (
              <p className="py-8 text-center text-sm text-muted">正在加载正文块…</p>
            ) : (
              <article className="flex flex-col gap-4 text-sm/7 text-foreground">
                {currentPreview.blocks.map(({ id, block }) => {
                  if (block.type === 'text') {
                    return (
                      <p key={id} className="whitespace-pre-wrap">
                        {block.content}
                      </p>
                    );
                  }
                  const imageFile =
                    chapter !== null ? findNovelImage(chapter.files, block.url) : undefined;
                  const imageSrc = imageFile?.previewUrl ?? null;
                  return (
                    <figure
                      key={id}
                      className="
                        flex flex-col items-center gap-1.5 rounded-xl border border-border/70
                        bg-surface-secondary/40 p-3
                      "
                    >
                      {imageSrc !== null ? (
                        <img
                          alt={`正文插图 ${block.url}`}
                          className="max-h-105 max-w-full rounded-lg object-contain"
                          decoding="async"
                          loading="lazy"
                          src={imageSrc}
                        />
                      ) : (
                        <div className="flex items-center gap-2 py-6 text-xs text-muted">
                          <ImageOff aria-hidden="true" className="size-4" />
                          <span>插图暂不可预览（{block.url}）</span>
                        </div>
                      )}
                    </figure>
                  );
                })}
              </article>
            )}
          </Modal.Body>

          <Modal.Footer className="border-t border-separator pt-3">
            <Button size="sm" type="button" variant="secondary" onPress={() => onOpenChange(false)}>
              关闭预览
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
