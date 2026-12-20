/** 返回扣除经典滚动条槽位后的可见视口宽度，兼容 Blink clientWidth 含槽位怪癖与测试环境。 */
export const getLayoutViewportWidth = (win: Window = window, doc: Document = document): number => {
  const root = doc.documentElement;
  const candidates = [root.clientWidth, root.offsetWidth].filter((width) => width > 0);
  if (candidates.length > 0) {
    return Math.min(...candidates);
  }
  return win.innerWidth;
};
