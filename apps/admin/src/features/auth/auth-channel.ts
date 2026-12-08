import { z } from 'zod';

import { AuthAdminSchema } from '@moelian/contracts/auth';
import type { AuthAdmin } from '@moelian/contracts/auth';

export const AUTH_CHANNEL_NAME = 'moelian:auth';

const AuthLogoutReasonSchema = z.enum(['manual', 'expired', 'disabled']);
export type AuthLogoutReason = z.infer<typeof AuthLogoutReasonSchema>;

const AuthChannelMetaSchema = z.object({
  senderId: z.string().min(1),
  sentAt: z.number(),
});

const AuthChannelMessageSchema = z.discriminatedUnion('type', [
  AuthChannelMetaSchema.extend({
    type: z.literal('session'),
    accessToken: z.string().min(1),
    admin: AuthAdminSchema,
  }),
  AuthChannelMetaSchema.extend({
    type: z.literal('profile'),
    admin: AuthAdminSchema,
  }),
  AuthChannelMetaSchema.extend({
    type: z.literal('logout'),
    reason: AuthLogoutReasonSchema,
  }),
]);

export type AuthChannelMessage = z.infer<typeof AuthChannelMessageSchema>;

export interface AuthChannelOptions {
  readonly channelName?: string;
  readonly tabId?: string;
  readonly lazy?: boolean;
  readonly createChannel?: (name: string) => BroadcastChannel | null;
}

export interface AuthChannel {
  readonly tabId: string;
  readonly supported: boolean;
  readonly postSession: (accessToken: string, admin: AuthAdmin) => void;
  readonly postProfile: (admin: AuthAdmin) => void;
  readonly postLogout: (reason: AuthLogoutReason) => void;
  readonly subscribe: (listener: (message: AuthChannelMessage) => void) => () => void;
  readonly close: () => void;
}

const createTabId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const openNativeBroadcastChannel = (name: string): BroadcastChannel | null => {
  if (typeof BroadcastChannel !== 'function') {
    return null;
  }
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
};

export const parseAuthChannelMessage = (raw: unknown): AuthChannelMessage | null => {
  const parsed = AuthChannelMessageSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

export const createAuthChannel = (options?: AuthChannelOptions): AuthChannel => {
  const channelName = options?.channelName ?? AUTH_CHANNEL_NAME;
  const tabId = options?.tabId ?? createTabId();
  const isLazy = options?.lazy === true;
  const openChannel = (): BroadcastChannel | null =>
    options?.createChannel !== undefined
      ? options.createChannel(channelName)
      : openNativeBroadcastChannel(channelName);

  const listeners = new Set<(message: AuthChannelMessage) => void>();
  let channel: BroadcastChannel | null = null;
  let initialized = false;
  let closed = false;

  const handleMessage = (event: MessageEvent<unknown>): void => {
    const message = parseAuthChannelMessage(event.data);
    if (message === null || message.senderId === tabId) {
      return;
    }
    for (const listener of listeners) {
      listener(message);
    }
  };

  const ensureChannel = (): BroadcastChannel | null => {
    if (closed) {
      return null;
    }
    if (!initialized) {
      initialized = true;
      channel = openChannel();
      if (channel !== null) {
        channel.addEventListener('message', handleMessage);
      }
    }
    return channel;
  };

  if (!isLazy) {
    ensureChannel();
  }

  const post = (message: AuthChannelMessage): void => {
    const active = ensureChannel();
    if (active === null) {
      return;
    }
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage 仅接受单参数且天然同源
    active.postMessage(message);
  };

  return {
    tabId,
    get supported(): boolean {
      if (closed) {
        return false;
      }
      return ensureChannel() !== null;
    },
    postSession: (accessToken, admin) =>
      post({
        type: 'session',
        accessToken,
        admin,
        senderId: tabId,
        sentAt: Date.now(),
      }),
    postProfile: (admin) =>
      post({
        type: 'profile',
        admin,
        senderId: tabId,
        sentAt: Date.now(),
      }),
    postLogout: (reason) =>
      post({
        type: 'logout',
        reason,
        senderId: tabId,
        sentAt: Date.now(),
      }),
    subscribe: (listener) => {
      if (closed) {
        return () => undefined;
      }
      ensureChannel();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      listeners.clear();
      if (channel !== null) {
        channel.removeEventListener('message', handleMessage);
        channel.close();
        channel = null;
      }
    },
  };
};

// 惰性打开 BroadcastChannel，避免导入期副作用与测试 stub 顺序冲突。
export const authChannel = createAuthChannel({ lazy: true });

if (import.meta.hot !== undefined) {
  import.meta.hot.dispose(() => {
    authChannel.close();
  });
}
