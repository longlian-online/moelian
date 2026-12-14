const HOVER_CAPABILITY_MEDIA_QUERY = '(hover: hover)';

export default defineNuxtPlugin((nuxtApp) => {
  const { isMobile } = useDevice();
  const canHover = ref(false);

  if (import.meta.client && typeof window.matchMedia === 'function') {
    const media = window.matchMedia(HOVER_CAPABILITY_MEDIA_QUERY);
    const syncHover = () => {
      canHover.value = media.matches;
    };
    syncHover();
    media.addEventListener('change', syncHover);
  }

  const isTooltipEnabled = computed(() => canHover.value && !isMobile.value);
  const { directive } = createTooltipDirective({
    appContext: nuxtApp.vueApp._context,
    isEnabled: isTooltipEnabled,
  });

  nuxtApp.vueApp.directive('tooltip', directive);
});
