export const useClipboard = () => {
  const showTip = useTip();

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showTip('复制成功', { color: 'success', icon: 'mdi:check-circle' });
      return true;
    } catch {
      showTip('复制失败', { color: 'error', icon: 'mdi:alert-circle' });
      return false;
    }
  };

  return { copyText };
};
