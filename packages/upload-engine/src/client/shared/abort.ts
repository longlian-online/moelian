export const createAbortError = (signalOrMessage?: AbortSignal | string): unknown => {
  if (typeof signalOrMessage === 'string') {
    return new DOMException(signalOrMessage, 'AbortError');
  }
  return signalOrMessage?.reason ?? new DOMException('上传已取消', 'AbortError');
};
