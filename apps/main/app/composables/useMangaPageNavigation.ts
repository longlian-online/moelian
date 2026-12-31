const getTapZone = (event: MouseEvent) => {
  const windowElement = event.currentTarget as HTMLElement;
  return getMangaTapZone(event.clientX, windowElement.getBoundingClientRect());
};

export const useMangaPageNavigation = (
  pageIndex: Ref<number>,
  pageCount: Readonly<Ref<number>>,
  readingMode: Readonly<Ref<boolean>>,
  onBoundary?: (edge: 'start' | 'end') => void,
) => {
  const tapZone = ref<ReturnType<typeof getMangaTapZone>>('center');

  const turnPage = (side: 'left' | 'right') => {
    const forward = readingMode.value ? side === 'left' : side === 'right';
    const target = pageIndex.value + (forward ? 1 : -1);
    if (target >= 0 && target < pageCount.value) {
      pageIndex.value = target;
    } else if (pageCount.value > 0) {
      onBoundary?.(forward ? 'end' : 'start');
    }
  };

  const handleClick = (event: MouseEvent) => {
    if (
      event.target instanceof Element &&
      event.target.closest('button, a, input, .reader-chapter-end, .reader-classification-prompt')
    )
      return;
    const zone = getTapZone(event);
    if (zone !== 'center') turnPage(zone);
  };

  const handleMouseMove = (event: MouseEvent) => {
    tapZone.value = getTapZone(event);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (document.querySelector('.v-overlay--active')) return;
    if (
      event.target instanceof Element &&
      event.target.closest(
        'button, a, input, select, textarea, [contenteditable], .manga-reader-top',
      )
    )
      return;
    event.preventDefault();
    turnPage(event.key === 'ArrowLeft' ? 'left' : 'right');
  };

  onMounted(() => document.addEventListener('keydown', handleKeyDown));
  onBeforeUnmount(() => document.removeEventListener('keydown', handleKeyDown));

  const touchOptions = {
    left: () => turnPage('right'),
    right: () => turnPage('left'),
  };

  return { tapZone, handleClick, handleMouseMove, touchOptions };
};
