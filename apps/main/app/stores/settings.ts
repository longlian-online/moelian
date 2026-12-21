export type SettingKey = 'pageLayout' | 'scrollDirection' | 'readingMode' | 'showEndingTags';

export const useSettingsStore = defineStore('settings', () => {
  const cookieOptions = { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' as const };

  const boolCookie = (key: SettingKey, defaultValue: boolean) =>
    useCookie<boolean>(key, {
      default: () => defaultValue,
      ...cookieOptions,
      decode: (value) => value === 'true',
      encode: (value) => String(value),
    });

  const pageLayout = boolCookie('pageLayout', false);
  const scrollDirection = boolCookie('scrollDirection', false);
  const readingMode = boolCookie('readingMode', false);
  const showEndingTags = boolCookie('showEndingTags', false);

  const setSetting = (key: SettingKey, value: boolean) => {
    switch (key) {
      case 'pageLayout':
        pageLayout.value = value;
        break;
      case 'scrollDirection':
        scrollDirection.value = value;
        break;
      case 'readingMode':
        readingMode.value = value;
        break;
      case 'showEndingTags':
        showEndingTags.value = value;
        break;
    }
  };

  return {
    pageLayout,
    scrollDirection,
    readingMode,
    showEndingTags,
    setSetting,
  };
});
