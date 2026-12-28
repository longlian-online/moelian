import { Button, FieldError, Label, Modal, Spinner, TextArea, TextField } from '@heroui/react';
import { ArrowRight, Flame, Save } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';

import { RECOMMENDATION_NOTE_MAX_LENGTH } from './recommendation-form';
import type { RecommendationConfigChange } from './recommendation-form';

export interface RecommendationPublishDialogProps {
  isOpen: boolean;
  activeVersion: number | null;
  changes: ReadonlyArray<RecommendationConfigChange>;
  isSubmitting: boolean;
  submitError: string | null;
  onOpenChange: (open: boolean) => void;
  onClearSubmitError: () => void;
  onConfirm: (note: string) => Promise<void> | void;
}

interface PublishDialogBodyProps {
  activeVersion: number | null;
  changes: ReadonlyArray<RecommendationConfigChange>;
  isSubmitting: boolean;
  submitError: string | null;
  onClose: () => void;
  onClearSubmitError: () => void;
  onConfirm: (note: string) => Promise<void> | void;
}

const PublishDialogBody = ({
  activeVersion,
  changes,
  isSubmitting,
  submitError,
  onClose,
  onClearSubmitError,
  onConfirm,
}: PublishDialogBodyProps) => {
  const [snapshot] = useState(() => ({ activeVersion, changes }));
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);

  const nextVersionLabel =
    snapshot.activeVersion !== null
      ? `v${snapshot.activeVersion} → v${snapshot.activeVersion + 1}`
      : '发布 v1';
  const hasHeatRefreshChange = snapshot.changes.some((item) => item.scope === 'heat_refresh');

  const handleSubmit = (): void => {
    if (isSubmitting || snapshot.changes.length === 0) {
      return;
    }
    if (note.length > RECOMMENDATION_NOTE_MAX_LENGTH) {
      setNoteError(`备注最多 ${RECOMMENDATION_NOTE_MAX_LENGTH} 字`);
      return;
    }
    setNoteError(null);
    void onConfirm(note);
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        handleSubmit();
      }}
    >
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header className="flex flex-row items-center gap-3 border-b border-separator/80 pr-8 pb-3.5">
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <Save aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </Modal.Icon>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Modal.Heading>发布推荐配置</Modal.Heading>
            <StatusBadge className="tabular-nums" tone="accent">
              {nextVersionLabel}
            </StatusBadge>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            核对本次调整的参数项，确认后将生成新版本并立即同步刷新线上缓存
          </p>
        </div>
      </Modal.Header>

      <Modal.Body className="mt-0! studio-scrollbar-auto py-4">
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-muted">
                本次变更（共 {snapshot.changes.length} 项）
              </span>
            </div>

            <div
              className="
                divide-y divide-separator/70 rounded-xl border border-border/70
                bg-surface-secondary/45
              "
            >
              {snapshot.changes.map((change) => (
                <div
                  key={change.key}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-medium text-foreground">{change.label}</span>
                  <div className="flex shrink-0 items-center gap-2 tabular-nums">
                    <span className="text-muted">{change.before}</span>
                    <ArrowRight
                      aria-hidden="true"
                      className="size-3 text-muted/65"
                      strokeWidth={1.75}
                    />
                    <span className="font-semibold text-accent">{change.after}</span>
                  </div>
                </div>
              ))}
            </div>

            {hasHeatRefreshChange ? (
              <div
                className="
                  flex items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft/35 px-3
                  py-2 text-xs/relaxed text-muted
                "
              >
                <Flame
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-warning-soft-foreground"
                  strokeWidth={1.75}
                />
                <span>
                  本次含热度榜衰减或互动权重调整，发布后将在下次定时任务或手动点击「手动重算热度榜」时生效。
                </span>
              </div>
            ) : null}
          </section>

          <TextField
            fullWidth
            isDisabled={isSubmitting}
            isInvalid={noteError !== null}
            name="recommendation-publish-note"
            value={note}
            onChange={(value) => {
              setNote(value);
              if (noteError !== null) {
                setNoteError(null);
              }
              if (submitError !== null) {
                onClearSubmitError();
              }
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <Label>本次发布备注（选填）</Label>
              <span className="text-xs text-muted tabular-nums">
                {note.length} / {RECOMMENDATION_NOTE_MAX_LENGTH}
              </span>
            </div>
            <TextArea
              fullWidth
              maxLength={RECOMMENDATION_NOTE_MAX_LENGTH}
              placeholder="记录本次调参意图，便于后续版本历史与效果复盘对照（例如：调高最新路占比至 65% 以加强新作曝光）"
              rows={3}
              variant="secondary"
            />
            {noteError !== null ? <FieldError>{noteError}</FieldError> : null}
          </TextField>

          {submitError !== null ? <FormAlertBanner message={submitError} /> : null}
        </div>
      </Modal.Body>

      <Modal.Footer className="mt-0! border-t border-separator/80 pt-3.5">
        <Button
          isDisabled={isSubmitting}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={onClose}
        >
          取消
        </Button>
        <Button
          isDisabled={snapshot.changes.length === 0 || isSubmitting}
          isPending={isSubmitting}
          size="sm"
          type="submit"
          variant="primary"
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>发布中…</span>
              </>
            ) : (
              '确认发布'
            )
          }
        </Button>
      </Modal.Footer>
    </form>
  );
};

export const RecommendationPublishDialog = ({
  isOpen,
  activeVersion,
  changes,
  isSubmitting,
  submitError,
  onOpenChange,
  onClearSubmitError,
  onConfirm,
}: RecommendationPublishDialogProps) => {
  const openSession = useDialogOpenSession(isOpen);

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={isOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (isSubmitting && !nextOpen) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex max-h-[84dvh] flex-col
            sm:max-w-135
          "
          data-testid="recommendation-publish-dialog"
        >
          <PublishDialogBody
            key={openSession}
            activeVersion={activeVersion}
            changes={changes}
            isSubmitting={isSubmitting}
            submitError={submitError}
            onClearSubmitError={onClearSubmitError}
            onClose={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
