import { Alert, Button, Modal, toast } from '@heroui/react';
import { Check, Copy, KeyRound } from 'lucide-react';

import { useCopyFeedback } from '@/hooks/useCopyFeedback';

export interface OneTimePasswordPayload {
  mode: 'create' | 'reset';
  username: string;
  nickname?: string;
  password: string;
}

export interface OneTimePasswordDialogProps {
  isOpen: boolean;
  payload: OneTimePasswordPayload | null;
  onOpenChange: (open: boolean) => void;
}

type CopiedTarget = 'all' | 'password';

export const OneTimePasswordDialog = ({
  isOpen,
  payload,
  onOpenChange,
}: OneTimePasswordDialogProps) => {
  const { copiedKey, copy, reset } = useCopyFeedback<CopiedTarget>();

  const handleCopyAll = async (): Promise<void> => {
    if (payload === null) {
      return;
    }
    const ok = await copy('all', `用户名：${payload.username}\n密码：${payload.password}`);
    if (!ok) {
      toast.danger('复制失败，请手动选中复制');
      return;
    }
    toast.success('已复制账号和密码');
  };

  const handleCopyPassword = async (): Promise<void> => {
    if (payload === null) {
      return;
    }
    const ok = await copy('password', payload.password);
    if (!ok) {
      toast.danger('复制失败，请手动选中复制');
      return;
    }
    toast.success('已复制密码');
  };

  return (
    <Modal.Backdrop
      isDismissable={false}
      isKeyboardDismissDisabled
      isOpen={isOpen && payload !== null}
      variant="blur"
      onOpenChange={() => {}}
    >
      <Modal.Container placement="center" size="sm">
        <Modal.Dialog className="sm:max-w-115">
          {payload !== null ? (
            <>
              <Modal.Header>
                <Modal.Icon className="bg-warning-soft text-warning-soft-foreground">
                  <KeyRound aria-hidden="true" className="size-5" strokeWidth={1.75} />
                </Modal.Icon>
                <Modal.Heading>
                  {payload.mode === 'create' ? '成员账号已创建' : '密码已重置'}
                </Modal.Heading>
              </Modal.Header>

              <Modal.Body className="studio-scrollbar py-4">
                <div className="flex flex-col gap-4">
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>请立即保存一次性密码</Alert.Title>
                      <Alert.Description>
                        此 12 位随机密码仅展示这一次，关闭后无法再次查看。
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>

                  <div
                    className="
                      flex flex-col gap-3 rounded-2xl border border-separator
                      bg-surface-secondary/60 p-4 tabular-nums
                    "
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs text-muted">用户名</span>
                      <span className="font-mono text-sm font-medium text-foreground select-all">
                        {payload.username}
                      </span>
                    </div>
                    {payload.nickname ? (
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs text-muted">显示昵称</span>
                        <span className="text-sm text-foreground">{payload.nickname}</span>
                      </div>
                    ) : null}
                    <div
                      className="
                        flex items-center justify-between gap-3 border-t border-separator/80 pt-3
                      "
                    >
                      <span className="text-xs text-muted">一次性随机密码</span>
                      <code
                        className="
                          rounded-lg border border-border/80 bg-surface px-2.5 py-1 font-mono
                          text-base font-semibold tracking-wider text-foreground select-all
                        "
                        data-testid="one-time-password-value"
                      >
                        {payload.password}
                      </code>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      className="flex-1"
                      size="sm"
                      type="button"
                      variant="secondary"
                      onPress={() => void handleCopyAll()}
                    >
                      {copiedKey === 'all' ? (
                        <>
                          <Check
                            aria-hidden="true"
                            className="size-3.5 text-success"
                            strokeWidth={1.75}
                          />
                          已复制账号密码
                        </>
                      ) : (
                        <>
                          <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                          一键复制账号密码
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      type="button"
                      variant="tertiary"
                      onPress={() => void handleCopyPassword()}
                    >
                      {copiedKey === 'password' ? (
                        <>
                          <Check
                            aria-hidden="true"
                            className="size-3.5 text-success"
                            strokeWidth={1.75}
                          />
                          已复制密码
                        </>
                      ) : (
                        '仅复制密码'
                      )}
                    </Button>
                  </div>
                </div>
              </Modal.Body>

              <Modal.Footer>
                <Button
                  type="button"
                  variant="primary"
                  onPress={() => {
                    reset();
                    onOpenChange(false);
                  }}
                >
                  我已保存，关闭
                </Button>
              </Modal.Footer>
            </>
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
