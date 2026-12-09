import { Button, Modal } from '@heroui/react';
import { BookText, FilePenLine, ImageOff, Images } from 'lucide-react';
import { useState } from 'react';

import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';
import type { AdminChapterPreviewOutput } from '@moelian/contracts/admin';
import { ContentType } from '@moelian/contracts/common';

export interface ChapterPreviewModalProps {
  readonly preview: AdminChapterPreviewOutput | null;
  readonly onClose: () => void;
  readonly onEditNovel?: (chapterId: number) => void;
  readonly onEditManga?: (chapterId: number) => void;
}

const PreviewNovelImage = ({ url, label }: { readonly url: string; readonly label: string }) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (failedSrc === url) {
    return (
      <div
        className="
          flex flex-col items-center gap-1.5 rounded-xl border border-border/70
          bg-surface-secondary/50 px-6 py-8 text-xs text-muted
        "
      >
        <ImageOff aria-hidden="true" className="size-5 opacity-70" />
        <span>插图加载失败（{label}）</span>
      </div>
    );
  }

  return (
    <figure className="flex justify-center rounded-xl border border-border/70 bg-surface-secondary/35 p-3">
      <img
        alt={label}
        className="max-h-115 max-w-full rounded-lg object-contain"
        decoding="async"
        loading="lazy"
        src={url}
        onError={() => setFailedSrc(url)}
      />
    </figure>
  );
};

export const ChapterPreviewModal = ({
  preview,
  onClose,
  onEditNovel,
  onEditManga,
}: ChapterPreviewModalProps) => {
  const [pageState, setPageState] = useState<{
    readonly chapterId: number;
    readonly index: number;
  }>({ chapterId: 0, index: 0 });
  // 退出过渡期保留末次预览快照，避免过早卸载 Modal/Lightbox 打断 HeroUI 退场动画与焦点恢复。
  const [cachedPreview, setCachedPreview] = useState<AdminChapterPreviewOutput | null>(preview);
  if (preview !== null && preview !== cachedPreview) {
    setCachedPreview(preview);
  }

  const displayPreview = preview ?? cachedPreview;
  const isMangaOpen = preview !== null && preview.contentType === ContentType.Manga;
  const isNovelOpen = preview !== null && preview.contentType === ContentType.Novel;

  const mangaPreview =
    displayPreview !== null && displayPreview.contentType === ContentType.Manga
      ? displayPreview
      : null;
  const novelPreview =
    displayPreview !== null && displayPreview.contentType === ContentType.Novel
      ? displayPreview
      : null;

  const mangaItems: ReadonlyArray<LightboxImageItem> =
    mangaPreview !== null
      ? mangaPreview.urls.map((url, index) => ({
          id: `${mangaPreview.chapterId}-${index}`,
          src: url,
          alt: `${mangaPreview.title} 第 ${index + 1} 页`,
          title: `${mangaPreview.title} · 第 ${index + 1} / ${mangaPreview.urls.length} 页`,
        }))
      : [];
  const currentMangaIndex =
    mangaPreview !== null && pageState.chapterId === mangaPreview.chapterId ? pageState.index : 0;

  const keyedNovelBlocks =
    novelPreview !== null
      ? novelPreview.blocks.map((block, seq) => ({
          id: `${novelPreview.chapterId}:${seq}`,
          block,
          seq,
        }))
      : [];

  return (
    <>
      <Lightbox
        headerActions={
          onEditManga !== undefined && mangaPreview !== null ? (
            <Button
              className="
                border border-on-scrim/20 bg-on-scrim/10 text-on-scrim
                hover:bg-on-scrim/20
              "
              size="sm"
              type="button"
              variant="ghost"
              onPress={() => onEditManga(mangaPreview.chapterId)}
            >
              <Images aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              编辑页面
            </Button>
          ) : undefined
        }
        index={currentMangaIndex}
        items={mangaItems}
        open={isMangaOpen}
        showVirtualThumbnails
        onIndexChange={(nextIndex) => {
          if (mangaPreview !== null) {
            setPageState({ chapterId: mangaPreview.chapterId, index: nextIndex });
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
      />

      <Modal.Backdrop
        isDismissable
        isOpen={isNovelOpen}
        variant="blur"
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
      >
        <Modal.Container placement="center" size="lg">
          <Modal.Dialog
            className="
              flex max-h-[86dvh] flex-col
              sm:max-w-185
            "
            data-testid="novel-chapter-preview-modal"
          >
            <Modal.CloseTrigger />
            <Modal.Header className="flex items-start justify-between gap-3 border-b border-separator pb-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                  <BookText aria-hidden="true" className="size-4" strokeWidth={1.75} />
                </Modal.Icon>
                <div className="min-w-0">
                  <Modal.Heading className="truncate">{novelPreview?.title ?? ''}</Modal.Heading>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    {novelPreview !== null && novelPreview.wordCount !== null
                      ? `共 ${novelPreview.wordCount.toLocaleString('zh-CN')} 字`
                      : '历史章节未统计字数'}
                  </p>
                </div>
              </div>
            </Modal.Header>

            <Modal.Body className="studio-scrollbar py-4">
              {keyedNovelBlocks.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted">该章节暂无正文内容。</p>
              ) : (
                <article className="flex flex-col gap-4 text-sm/7 text-foreground">
                  {keyedNovelBlocks.map(({ id, block, seq }) =>
                    block.type === 'text' ? (
                      <p key={id} className="whitespace-pre-wrap">
                        {block.content}
                      </p>
                    ) : (
                      <PreviewNovelImage
                        key={id}
                        label={`${novelPreview?.title ?? '章节'} 插图 ${seq + 1}`}
                        url={block.url}
                      />
                    ),
                  )}
                </article>
              )}
            </Modal.Body>

            <Modal.Footer className="border-t border-separator pt-3">
              {onEditNovel !== undefined && novelPreview !== null ? (
                <Button
                  size="sm"
                  type="button"
                  variant="secondary"
                  onPress={() => onEditNovel(novelPreview.chapterId)}
                >
                  <FilePenLine aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  编辑正文
                </Button>
              ) : null}
              <Button size="sm" type="button" variant="secondary" onPress={onClose}>
                关闭预览
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
};
