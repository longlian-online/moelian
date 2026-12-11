export const useCurrentTime = () => {
  const currentTime = ref(new Date());
  let timer: ReturnType<typeof setTimeout> | null = null;

  const formattedTime = computed(() => {
    const now = currentTime.value;
    return `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
  });

  const scheduleNextUpdate = () => {
    const now = new Date();
    const msUntilNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();

    timer = setTimeout(
      () => {
        currentTime.value = new Date();
        scheduleNextUpdate();
      },
      Math.max(0, msUntilNextMinute),
    );
  };

  onMounted(scheduleNextUpdate);

  onUnmounted(() => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  });

  return { formattedTime };
};
