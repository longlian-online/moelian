export const captureClientError = async (error: Error, tags: Record<string, string | number>) => {
  if (import.meta.server || error.name === 'AbortError') return;
  try {
    await window.umami?.captureException?.(error, { tags });
  } catch {
    // pass
  }
};
