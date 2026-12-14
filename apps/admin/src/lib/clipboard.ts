interface ClipboardWriter {
  writeText: (text: string) => Promise<void>;
}

const isClipboardWriter = (value: unknown): value is ClipboardWriter =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'writeText') === 'function';

const resolveClipboardWriter = (): ClipboardWriter | null => {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const candidate: unknown = Reflect.get(navigator, 'clipboard');
  return isClipboardWriter(candidate) ? candidate : null;
};

export const canWriteToClipboard = (): boolean => resolveClipboardWriter() !== null;

export const writeTextToClipboard = async (text: string): Promise<boolean> => {
  const writer = resolveClipboardWriter();
  if (writer === null) {
    return false;
  }
  try {
    await writer.writeText(text);
    return true;
  } catch {
    return false;
  }
};
