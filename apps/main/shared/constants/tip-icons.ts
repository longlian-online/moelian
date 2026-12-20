// 全局提示受控动作图标白名单，同时喂给 @nuxt/icon 静态构建打包。
export const TIP_CUSTOM_ICONS = {
  download: 'mdi:download',
} as const;

export type TipIcon = keyof typeof TIP_CUSTOM_ICONS;
