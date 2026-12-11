/** 页面列表稍等输入停顿再筛选；下拉联想仍可立即请求。 */
export const useLiveSearch = (search: (key?: string) => unknown, delay = 250) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let composing = false;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const update = (value: string | null | undefined) => {
    cancel();
    const key = (value ?? '').trim();
    if (composing || key.length > 100) return;
    timer = setTimeout(() => {
      timer = undefined;
      void search(key.length > 0 ? key : undefined);
    }, delay);
  };
  const startComposition = () => {
    composing = true;
    cancel();
  };
  const finishComposition = (value: string | null | undefined, shouldSearch = true) => {
    composing = false;
    if (shouldSearch) update(value);
  };
  onScopeDispose(cancel);
  return { update, cancel, startComposition, finishComposition };
};
