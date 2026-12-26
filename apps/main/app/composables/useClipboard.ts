export const useClipboard = () => {
  const tip = useTip();

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      tip.success('复制成功');
      return true;
    } catch {
      tip.error('复制失败');
      return false;
    }
  };

  return { copyText };
};
