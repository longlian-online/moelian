import { onBeforeUnmount, onMounted, ref, toValue, watch } from 'vue';
import type { MaybeRefOrGetter } from 'vue';

/** 各阅读模式共享方向累计；导航可额外指定顶部和搜索展开时强制显示。 */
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
