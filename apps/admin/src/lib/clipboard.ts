interface ClipboardWriter {
  writeText: (text: string) => Promise<void>;
}

const isClipboardWriter = (value: unknown): value is ClipboardWriter =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'writeText') === 'function';

export const writeTextToClipboard = async (text: string): Promise<boolean> => {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const candidate: unknown = Reflect.get(navigator, 'clipboard');
  if (!isClipboardWriter(candidate)) {
    return false;
  }
  try {
    await candidate.writeText(text);
    return true;
  } catch {
    return false;
  }
};
