import { readonly } from 'vue';

import { useRequestHeaders, useState } from '#app';
import { detectSafariVersion, isSafariMobile } from '~/utils/safariVersionDetect';

export function useSafariBook3dWorkaround() {
  const enabled = useState<boolean>('safari-book3d-workaround', () => {
    // 水合复用服务端 payload；仅在没有已有状态时读取当前环境的 UA。
    const userAgent =
      useRequestHeaders(['user-agent'])['user-agent'] ??
      (typeof navigator === 'undefined' ? '' : navigator.userAgent);
    const version = detectSafariVersion(userAgent);

    // MOE-11：27.0–27.2 是临时覆盖范围，不代表更高版本已确认修复。
    return (
      isSafariMobile(userAgent) && version !== null && version.major === 27 && version.minor <= 2
    );
  });

  return readonly(enabled);
}
