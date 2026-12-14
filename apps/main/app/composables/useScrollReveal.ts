const VUETIFY_SCROLL_BLOCKED_CLASS = 'v-overlay-scroll-blocked';

export const useScrollReveal = (
  initialVisible = false,
  options: {
    showAtTop?: MaybeRefOrGetter<number>;
    alwaysVisible?: MaybeRefOrGetter<boolean>;
    clampToDocument?: boolean;
    animationFrame?: boolean;
    scrollElement?: MaybeRefOrGetter<HTMLElement | null>;
    paused?: MaybeRefOrGetter<boolean>;
    onDirection?: (show: boolean) => void;
  } = {},
) => {
  const visible = ref(initialVisible);
  let previousY = 0;
  let distance = 0;
  let frame = 0;
  let scrollTarget: HTMLElement | Window | undefined;
  const readY = () =>
    toValue(options.scrollElement)?.scrollTop ??
    Math.max(
      0,
      options.clampToDocument
        ? Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight)
        : window.scrollY,
    );
  const update = () => {
    frame = 0;
    // HACK: Vuetify block 滚动锁会将 html 设为 fixed 致 scrollY 归零，跳过此期间的伪滚动事件。
    // TODO(main, 移除 Vuetify): 替换浮层滚动锁后移除该守卫。
    if (
      !toValue(options.scrollElement) &&
      document.documentElement.classList.contains(VUETIFY_SCROLL_BLOCKED_CLASS)
    ) {
      return;
    }
    const y = readY();
    const delta = y - previousY;
    previousY = y;
    if (toValue(options.paused)) {
      distance = 0;
      return;
    }
    if (toValue(options.alwaysVisible) || y <= (toValue(options.showAtTop) ?? -1)) {
      visible.value = true;
      distance = 0;
      return;
    }
    if (!delta) return;
    distance = Math.sign(delta) === Math.sign(distance) ? distance + delta : delta;
    if (Math.abs(distance) >= 8) {
      visible.value = distance < 0;
      options.onDirection?.(visible.value);
    }
  };
  const onScroll = () => {
    if (!options.animationFrame) update();
    else if (!frame) frame = requestAnimationFrame(update);
  };
  watch(
    () => toValue(options.alwaysVisible),
    (force) => {
      if (force) visible.value = true;
    },
  );
  onMounted(() => {
    previousY = readY();
    scrollTarget = toValue(options.scrollElement) ?? window;
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
  });
  onBeforeUnmount(() => {
    scrollTarget?.removeEventListener('scroll', onScroll);
    if (frame) cancelAnimationFrame(frame);
  });
  return visible;
};
