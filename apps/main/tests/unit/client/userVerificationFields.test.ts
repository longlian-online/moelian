// @vitest-environment happy-dom
import { ORPCError } from '@orpc/client';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { createVuetify } from 'vuetify';

import type { UserCodePurpose } from '@moelian/contracts/user';
import UserVerificationFields from '~/components/account/UserVerificationFields.vue';
import { useTipStore } from '~/stores/tips';

const { sendCodeMock } = vi.hoisted(() => ({
  sendCodeMock:
    vi.fn<
      (
        input: { body: { email: string; purpose: UserCodePurpose } },
        options?: { signal?: AbortSignal },
      ) => Promise<{ resendAfterSeconds: number }>
    >(),
}));

vi.mock('~/composables/useUserApi', () => ({
  useUserApi: () => ({
    auth: {
      sendCode: sendCodeMock,
    },
  }),
}));

vi.mock('~/lib/account/auth-channel', () => ({
  createUserAuthChannel: () => ({
    notify: vi.fn<() => void>(),
    subscribe: vi.fn<() => () => void>(() => () => {}),
    close: vi.fn<() => void>(),
  }),
}));

let cleanupApp: (() => void) | undefined;

const mountFields = (options: { purpose: UserCodePurpose; initialEmail?: string }) => {
  const email = ref(options.initialEmail ?? 'reader@example.com');
  const code = ref('');
  const pinia = createPinia();
  setActivePinia(pinia);

  const app = createApp(
    defineComponent({
      setup() {
        return () =>
          h(UserVerificationFields, {
            purpose: options.purpose,
            email: email.value,
            'onUpdate:email': (value: string) => {
              email.value = value;
            },
            code: code.value,
            'onUpdate:code': (value: string) => {
              code.value = value;
            },
          });
      },
    }),
  );
  app.use(pinia);
  app.use(createVuetify());

  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  cleanupApp = () => app.unmount();

  const sendButton = () => {
    const btn = host.querySelector<HTMLButtonElement>('button[type="button"]');
    if (!btn) throw new Error('缺少发送验证码按钮');
    return btn;
  };

  return { host, email, code, tipStore: useTipStore(pinia), sendButton };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('UserVerificationFields 异步发码提示与倒计时状态', () => {
  it('注册受理后提示留意邮箱，60 秒后切为重新发送并展示垃圾邮件提示，改邮箱重置状态', async () => {
    sendCodeMock.mockResolvedValueOnce({ resendAfterSeconds: 60 });
    const { host, email, tipStore, sendButton } = mountFields({ purpose: 'register' });
    await nextTick();
    expect(sendButton().textContent.trim()).toBe('获取验证码');

    sendButton().click();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();

    expect(sendCodeMock).toHaveBeenCalledWith(
      { body: { email: 'reader@example.com', purpose: 'register' } },
      expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
    );
    expect(tipStore.message).toBe('正在发送验证码，请留意邮箱');
    expect(sendButton().textContent).toContain('60s');
    expect(host.textContent).not.toContain('没收到验证码？');

    await vi.advanceTimersByTimeAsync(60_000);
    await nextTick();

    expect(sendButton().textContent.trim()).toBe('重新发送');
    expect(host.textContent).toContain('没收到验证码？请检查垃圾邮件，或重新发送。');

    email.value = 'other@example.com';
    await nextTick();

    expect(sendButton().textContent.trim()).toBe('获取验证码');
    expect(host.textContent).not.toContain('没收到验证码？');
  });

  it('找回密码受理后展示防枚举提示文案', async () => {
    sendCodeMock.mockResolvedValueOnce({ resendAfterSeconds: 60 });
    const { tipStore, sendButton } = mountFields({ purpose: 'reset_password' });
    await nextTick();

    sendButton().click();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();

    expect(tipStore.message).toBe('若邮箱已注册，请留意验证码邮件');
  });

  it('发码返回 429 限流错误时展示行内提示且不启动倒计时', async () => {
    sendCodeMock.mockRejectedValueOnce(
      new ORPCError('TOO_MANY_REQUESTS', {
        message: '请求过于频繁，请稍后再试',
        data: { retryAfterSeconds: 5 },
      }),
    );
    const { host, sendButton } = mountFields({ purpose: 'register' });
    await nextTick();

    sendButton().click();
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();

    expect(host.querySelector('p[role="alert"]')?.textContent).toBe('操作过于频繁，请 5 秒后重试');
    expect(sendButton().textContent.trim()).toBe('获取验证码');
    expect(host.textContent).not.toContain('没收到验证码？');
  });
});
