const USER_AUTH_CHANNEL_NAME = 'moelian:user-auth';

interface UserAuthSyncEvent {
  type: 'session-changed';
}

const channelByNuxtApp = new WeakMap<object, BroadcastChannel | null>();

const getOrCreateChannel = (scope: object): BroadcastChannel | null => {
  if (channelByNuxtApp.has(scope)) {
    return channelByNuxtApp.get(scope) ?? null;
  }
  if (!import.meta.client || typeof BroadcastChannel === 'undefined') {
    channelByNuxtApp.set(scope, null);
    return null;
  }
  try {
    const channel = new BroadcastChannel(USER_AUTH_CHANNEL_NAME);
    channelByNuxtApp.set(scope, channel);
    return channel;
  } catch {
    channelByNuxtApp.set(scope, null);
    return null;
  }
};

export const broadcastUserAuthChange = (scope: object): void => {
  const channel = getOrCreateChannel(scope);
  if (!channel) return;
  try {
    const payload: UserAuthSyncEvent = { type: 'session-changed' };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage 仅接受单参数
    channel.postMessage(payload);
  } catch {
    // 浏览器隐私模式或通道已关闭时静默忽略跨标签页通知。
  }
};

export const subscribeUserAuthChange = (scope: object, onChange: () => void): (() => void) => {
  const channel = getOrCreateChannel(scope);
  if (!channel) {
    return () => {};
  }
  const listener = (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (
      typeof data === 'object' &&
      data !== null &&
      'type' in data &&
      data.type === 'session-changed'
    ) {
      onChange();
    }
  };
  channel.addEventListener('message', listener);
  return () => {
    channel.removeEventListener('message', listener);
  };
};
