import { Button, Card, FieldError, Input, Label, Spinner, TextField, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useState } from 'react';
import type { z } from 'zod';

import { DevEnvBadge } from '@/components/DevEnvBadge';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { PasswordField } from '@/features/auth/auth-form-ui';
import { commitLoginSession } from '@/features/auth/auth-refresh';
import { extractOrpcErrorCode, orpcClient } from '@/lib/orpc';
import { AuthLoginBodySchema } from '@moelian/contracts/auth';
import type { AuthTokenResponse } from '@moelian/contracts/auth';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

export interface LoginPageProps {
  readonly onLoginSuccess: (response: AuthTokenResponse) => void;
}

interface LoginFieldErrors {
  readonly username: string | null;
  readonly password: string | null;
}

const LOGIN_ERROR_MESSAGES: Partial<Readonly<Record<AppErrorCode, string>>> = {
  INVALID_CREDENTIALS: APP_ERRORS.INVALID_CREDENTIALS.message,
  ADMIN_DISABLED: APP_ERRORS.ADMIN_DISABLED.message,
  TOO_MANY_REQUESTS: APP_ERRORS.TOO_MANY_REQUESTS.message,
};

const extractLoginFieldErrors = (zodError: z.ZodError): LoginFieldErrors => {
  let username: string | null = null;
  let password: string | null = null;
  for (const issue of zodError.issues) {
    const field = issue.path[0];
    if (field === 'username' && username === null) {
      username = issue.message;
    } else if (field === 'password' && password === null) {
      password = issue.message;
    }
  }
  return { username, password };
};

const resolveLoginErrorMessage = (error: unknown): string => {
  const code = extractOrpcErrorCode(error);
  if (code !== undefined && Object.hasOwn(LOGIN_ERROR_MESSAGES, code)) {
    const mapped: unknown = Reflect.get(LOGIN_ERROR_MESSAGES, code);
    if (typeof mapped === 'string') {
      return mapped;
    }
  }
  return '登录失败，请稍后重试';
};

export const LoginPage = ({ onLoginSuccess }: LoginPageProps) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleUsernameChange = (nextValue: string): void => {
    setUsername(nextValue);
    if (usernameError !== null) {
      setUsernameError(null);
    }
    if (formError !== null) {
      setFormError(null);
    }
  };

  const handlePasswordChange = (nextValue: string): void => {
    setPassword(nextValue);
    if (passwordError !== null) {
      setPasswordError(null);
    }
    if (formError !== null) {
      setFormError(null);
    }
  };

  const submitLogin = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }
    const parsed = AuthLoginBodySchema.safeParse({
      username: username.trim(),
      password,
    });
    if (!parsed.success) {
      const nextErrors = extractLoginFieldErrors(parsed.error);
      setUsernameError(nextErrors.username);
      setPasswordError(nextErrors.password);
      setFormError(null);
      return;
    }

    setUsernameError(null);
    setPasswordError(null);
    setFormError(null);
    setIsSubmitting(true);

    const { data, error } = await safe(orpcClient.auth.login({ body: parsed.data }));
    setIsSubmitting(false);

    if (error !== null) {
      setFormError(resolveLoginErrorMessage(error));
      return;
    }

    commitLoginSession(data.accessToken, data.admin);
    toast.success(`欢迎回来，${data.admin.nickname}`);
    onLoginSuccess(data);
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
      <Card
        className="
          w-full max-w-md gap-0 overflow-hidden border border-border/80 bg-surface p-0
          studio-fade-in shadow-sm
        "
      >
        <Card.Header className="flex flex-col gap-4 px-6 pt-7 pb-2">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <span
                className="
                  flex size-9 items-center justify-center rounded-xl bg-accent-soft text-sm
                  font-semibold text-accent-soft-foreground
                "
              >
                M
              </span>
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-semibold tracking-tight text-foreground">
                  moelian
                </span>
                <span className="text-xs font-medium text-accent">Studio</span>
              </div>
            </div>
            <DevEnvBadge />
          </div>
          <Card.Title className="text-xl font-semibold tracking-tight text-foreground">
            登录工作室
          </Card.Title>
        </Card.Header>

        <Card.Content className="px-6 pt-4 pb-6">
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void submitLogin();
            }}
          >
            <TextField
              fullWidth
              isDisabled={isSubmitting}
              isInvalid={usernameError !== null}
              name="username"
              value={username}
              onChange={handleUsernameChange}
            >
              <Label>用户名</Label>
              <Input autoComplete="username" placeholder="请输入管理员用户名" variant="secondary" />
              {usernameError !== null ? <FieldError>{usernameError}</FieldError> : null}
            </TextField>

            <PasswordField
              autoComplete="current-password"
              error={passwordError}
              isDisabled={isSubmitting}
              label="密码"
              name="password"
              placeholder="请输入登录密码"
              toggleHideLabel="隐藏密码"
              toggleShowLabel="显示密码"
              value={password}
              onChange={handlePasswordChange}
            />

            {formError !== null ? <FormAlertBanner message={formError} /> : null}

            <Button
              className="mt-1 w-full studio-press"
              isPending={isSubmitting}
              type="submit"
              variant="primary"
            >
              {({ isPending }) =>
                isPending ? (
                  <>
                    <Spinner color="current" size="sm" />
                    <span>正在登录…</span>
                  </>
                ) : (
                  '登录'
                )
              }
            </Button>
          </form>
        </Card.Content>

        <Card.Footer className="border-t border-separator/80 px-6 py-4">
          <p className="w-full text-center text-xs text-muted">忘记密码请联系其他站务成员重置</p>
        </Card.Footer>
      </Card>
    </main>
  );
};
