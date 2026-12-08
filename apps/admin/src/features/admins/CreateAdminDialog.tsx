import {
  Button,
  Description,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from '@heroui/react';
import { isDefinedError, safe } from '@orpc/client';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useDialogOpenSession } from '@/lib/ui-hooks';
import { AdminCreateBodySchema } from '@moelian/contracts/admin';
import type { AdminCreateOutput } from '@moelian/contracts/admin';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

const USERNAME_CONFLICT_CODE: AppErrorCode = 'USERNAME_CONFLICT';

export interface CreateAdminDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (created: AdminCreateOutput) => void;
}

interface CreateAdminFormBodyProps {
  readonly isSubmitting: boolean;
  readonly onSubmittingChange: (submitting: boolean) => void;
  readonly onClose: () => void;
  readonly onCreated: (created: AdminCreateOutput) => void;
}

const CreateAdminFormBody = ({
  isSubmitting,
  onSubmittingChange,
  onClose,
  onCreated,
}: CreateAdminFormBodyProps) => {
  const [username, setUsername] = useState('');
  const [nickname, setNickname] = useState('');
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }

    const parsed = AdminCreateBodySchema.safeParse({
      username: username.trim(),
      nickname: nickname.trim() ? nickname : undefined,
    });
    if (!parsed.success) {
      const userIssue = parsed.error.issues.find((issue) => issue.path[0] === 'username');
      const nickIssue = parsed.error.issues.find((issue) => issue.path[0] === 'nickname');
      setUsernameError(userIssue?.message ?? null);
      setNicknameError(nickIssue?.message ?? null);
      setFormError(
        userIssue === undefined && nickIssue === undefined
          ? (parsed.error.issues[0]?.message ?? '请检查表单内容')
          : null,
      );
      return;
    }

    setUsernameError(null);
    setNicknameError(null);
    setFormError(null);
    onSubmittingChange(true);

    const { data, error } = await safe(orpcClient.admin.admins.create({ body: parsed.data }));
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      const code = isDefinedError(error) ? error.code : extractOrpcErrorCode(error);
      if (code === USERNAME_CONFLICT_CODE) {
        setUsernameError(APP_ERRORS.USERNAME_CONFLICT.message);
        return;
      }
      setFormError('创建成员失败，请稍后重试');
      return;
    }

    void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.key() });
    onClose();
    onCreated(data);
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <UserPlus aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <Modal.Heading>新增站务成员</Modal.Heading>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          <TextField
            fullWidth
            isDisabled={isSubmitting}
            isInvalid={usernameError !== null}
            name="admin-username"
            value={username}
            onChange={(value) => {
              setUsername(value);
              if (usernameError !== null) {
                setUsernameError(null);
              }
              if (formError !== null) {
                setFormError(null);
              }
            }}
          >
            <Label>登录用户名</Label>
            <Input autoComplete="off" placeholder="例如：studio_editor" variant="secondary" />
            {usernameError !== null ? (
              <FieldError>{usernameError}</FieldError>
            ) : (
              <Description>6 至 18 位英文字母或下划线（_），创建后将生成 12 位随机密码</Description>
            )}
          </TextField>

          <TextField
            fullWidth
            isDisabled={isSubmitting}
            isInvalid={nicknameError !== null}
            name="admin-nickname"
            value={nickname}
            onChange={(value) => {
              setNickname(value);
              if (nicknameError !== null) {
                setNicknameError(null);
              }
            }}
          >
            <Label>显示昵称（可选）</Label>
            <Input placeholder="留空则默认与用户名相同（最多 32 个字符）" variant="secondary" />
            {nicknameError !== null ? <FieldError>{nicknameError}</FieldError> : null}
          </TextField>

          {formError !== null ? <FormAlertBanner message={formError} /> : null}
        </div>
      </Modal.Body>

      <Modal.Footer>
        <Button isDisabled={isSubmitting} type="button" variant="tertiary" onPress={onClose}>
          取消
        </Button>
        <Button isPending={isSubmitting} type="submit" variant="primary">
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>创建中…</span>
              </>
            ) : (
              '创建成员'
            )
          }
        </Button>
      </Modal.Footer>
    </form>
  );
};

export const CreateAdminDialog = ({ open, onOpenChange, onCreated }: CreateAdminDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const openSession = useDialogOpenSession(open);

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={open}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (isSubmitting && !nextOpen) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Modal.Container placement="center" size="sm">
        <Modal.Dialog className="sm:max-w-110">
          <CreateAdminFormBody
            key={openSession}
            isSubmitting={isSubmitting}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
            onSubmittingChange={setIsSubmitting}
          />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
