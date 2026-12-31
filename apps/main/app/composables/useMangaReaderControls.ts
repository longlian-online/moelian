export const useMangaReaderControls = (
  sheet: Ref<boolean>,
  vertical: Ref<boolean>,
  topVisible?: Ref<boolean>,
  suppressScrollNav?: Ref<boolean>,
) => {
  let lastY = 0;
  let distance = 0;
  let direction = 0;
  let frame = 0;
  let pointer = { x: 0, y: 0 };
  const onPointerDown = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
  };
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (
      !target?.closest('.v-main') ||
      target.closest(
        'button, a, input, .v-overlay, .manga-reader-bottom-sheet, .manga-reader-top, .reader-chapter-end, .reader-classification-prompt',
      )
    )
      return;

    const pageWindow = target.closest('.manga-page-window');
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) {
      // 拖动由滚动或 VWindow 的滑动手势处理。
      if (pageWindow) event.stopPropagation();
      return;
    }
    if (
      !vertical.value &&
      pageWindow &&
      getMangaTapZone(event.clientX, pageWindow.getBoundingClientRect()) !== 'center'
    )
      return;

    event.preventDefault();
    event.stopPropagation();
    sheet.value = !sheet.value;
  };
  const updateScroll = () => {
    frame = 0;
    const y = Math.max(0, window.scrollY);
    const delta = y - lastY;
    lastY = y;
    if (sheet.value || suppressScrollNav?.value) {
      // 弹层操作与连续阅读窗口裁剪补偿滚动期间，不触发顶部导航显隐。
      distance = 0;
      direction = 0;
      return;
    }
    if (!vertical.value || Math.abs(delta) < 1) return;
    const nextDirection = delta > 0 ? 1 : -1;
    distance = nextDirection === direction ? distance + Math.abs(delta) : Math.abs(delta);
    direction = nextDirection;
    if (distance >= 10) {
      // 滚动只控制顶部导航，完整阅读菜单保留手动呼出。
      if (topVisible) topVisible.value = direction < 0;
    }
  };
  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(updateScroll);
  };
  onMounted(() => {
    lastY = window.scrollY;
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('click', onClick, true);
    window.addEventListener('scroll', onScroll, { passive: true });
  });
  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('click', onClick, true);
    window.removeEventListener('scroll', onScroll);
    if (frame) cancelAnimationFrame(frame);
  });
};
