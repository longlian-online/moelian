const USER_AUTH_CHANNEL_NAME = 'moelian:user-auth';

interface UserAuthSyncEvent {
  type: 'session-changed';
}

export interface UserAuthChannel {
  notify: () => void;
  subscribe: (onChange: () => void) => () => void;
  close: () => void;
}

const isSessionChangedEvent = (data: unknown): data is UserAuthSyncEvent =>
  typeof data === 'object' && data !== null && 'type' in data && data.type === 'session-changed';

export const createUserAuthChannel = (
  createNativeChannel?: (name: string) => BroadcastChannel | null,
): UserAuthChannel => {
  const listeners = new Set<() => void>();
  let channel: BroadcastChannel | null = null;
  let initialized = false;
  let closed = false;

  const handleMessage = (event: MessageEvent<unknown>) => {
    if (!isSessionChangedEvent(event.data)) return;
    for (const listener of listeners) {
      listener();
    }
  };

  const ensureChannel = (): BroadcastChannel | null => {
    if (closed) return null;
    if (initialized) return channel;
    initialized = true;

    if (createNativeChannel) {
      try {
        channel = createNativeChannel(USER_AUTH_CHANNEL_NAME);
      } catch {
        channel = null;
      }
    } else if (import.meta.client && typeof BroadcastChannel === 'function') {
      try {
        channel = new BroadcastChannel(USER_AUTH_CHANNEL_NAME);
      } catch {
        channel = null;
      }
    }

    channel?.addEventListener('message', handleMessage);
    return channel;
  };

  const notify = (): void => {
    const active = ensureChannel();
    if (!active) return;
    try {
      const payload: UserAuthSyncEvent = { type: 'session-changed' };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage 仅接受单参数且天然同源
      active.postMessage(payload);
    } catch {
      // 浏览器隐私模式或通道已关闭时静默忽略跨标签页通知。
    }
  };

  const subscribe = (onChange: () => void): (() => void) => {
    if (closed) return () => {};
    ensureChannel();
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    listeners.clear();
    if (channel) {
      channel.removeEventListener('message', handleMessage);
      channel.close();
      channel = null;
    }
  };

  return { notify, subscribe, close };
};
