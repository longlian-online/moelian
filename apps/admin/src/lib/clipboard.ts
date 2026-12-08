const resolveClipboard = (): Clipboard | null => {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const candidate: unknown = Reflect.get(navigator, 'clipboard');
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    typeof Reflect.get(candidate, 'writeText') === 'function'
  ) {
    return candidate as Clipboard;
  }
  return null;
};

export const copyToClipboard = async (text: string): Promise<boolean> => {
  const clipboard = resolveClipboard();
  if (clipboard === null) {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};
