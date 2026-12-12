export const USER_SESSION_CHANNEL = 'moelian-user-session';
export const USER_RENEW_AHEAD_MS = 30_000;

export const clearLegacyUserToken = () => {
  try {
    window.localStorage.removeItem('moelian_user_token');
  } catch {
    // pass
  }
};

let channel: BroadcastChannel | undefined;

export const listenForSessionChanges = (onChange: () => void) => {
  if (!('BroadcastChannel' in window)) return undefined;
  const listener = new BroadcastChannel(USER_SESSION_CHANNEL);
  channel = listener;
  listener.addEventListener('message', onChange);
  return () => {
    listener.close();
    if (listener === channel) channel = undefined;
  };
};

// oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel 仅支持同源消息，没有 targetOrigin 参数
export const notifyUserSessionChange = () => channel?.postMessage('changed');
