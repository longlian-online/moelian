import { Button, FieldError, Label, Modal, Spinner, TextArea, TextField } from '@heroui/react';
import { ArrowRight, Save } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';

import { RATE_LIMIT_NOTE_MAX_LENGTH } from './rate-limit-form';
import type { RateLimitConfigChange } from './rate-limit-form';

export interface RateLimitPublishDialogProps {
  isOpen: boolean;
  activeVersion: number | null;
  changes: ReadonlyArray<RateLimitConfigChange>;
  isSubmitting: boolean;
  submitError: string | null;
  onOpenChange: (open: boolean) => void;
  onClearSubmitError: () => void;
  onConfirm: (note: string) => Promise<void> | void;
}

interface PublishDialogBodyProps {
  activeVersion: number | null;
  changes: ReadonlyArray<RateLimitConfigChange>;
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

  const handleSubmit = (): void => {
    if (isSubmitting || snapshot.changes.length === 0) {
      return;
    }
    if (note.length > RATE_LIMIT_NOTE_MAX_LENGTH) {
      setNoteError(`备注最多 ${RATE_LIMIT_NOTE_MAX_LENGTH} 字`);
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
            <Modal.Heading>发布访问防护策略变更</Modal.Heading>
            <StatusBadge className="tabular-nums" tone="accent">
              {nextVersionLabel}
            </StatusBadge>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            确认本次调整的动态限流覆写项，发布后将追加不可变版本快照并在 5 秒内同步全节点生效
          </p>
        </div>
      </Modal.Header>

      <Modal.Body className="mt-0! studio-scrollbar-auto py-4">
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <span className="text-xs font-semibold tracking-wide text-muted">
              本次变更明细（共 {snapshot.changes.length} 项）
            </span>
            <div
              className="
                divide-y divide-separator/70 rounded-xl border border-border/70
                bg-surface-secondary/45
              "
            >
              {snapshot.changes.map((change) => (
                <div
                  key={change.key}
                  className="
                    flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs
                  "
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-semibold text-foreground">{change.ruleLabel}</span>
                    <span className="text-2xs text-muted">
                      {change.label} · <code className="font-mono">{change.ruleKey}</code>
                    </span>
                  </div>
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
          </section>

          <TextField
            fullWidth
            isDisabled={isSubmitting}
            isInvalid={noteError !== null}
            name="rate-limit-publish-note"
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
                {note.length} / {RATE_LIMIT_NOTE_MAX_LENGTH}
              </span>
            </div>
            <TextArea
              fullWidth
              maxLength={RATE_LIMIT_NOTE_MAX_LENGTH}
              placeholder="记录本次调参背景，便于在趋势图与版本历史中复盘对照（例如：收紧搜索联想限流防脚本抓取）"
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

export const RateLimitPublishDialog = ({
  isOpen,
  activeVersion,
  changes,
  isSubmitting,
  submitError,
  onOpenChange,
  onClearSubmitError,
  onConfirm,
}: RateLimitPublishDialogProps) => {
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
            sm:max-w-140
          "
          data-testid="rate-limit-publish-dialog"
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
