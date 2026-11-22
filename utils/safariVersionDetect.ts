export interface SafariVersion {
  major: number;
  minor: number;
  patch?: number;
}

const otherBrowsers =
  /\b(?:Chrome|Chromium|CriOS|Firefox|FxiOS|Edg(?:e|A|iOS)?|OPR|OPiOS|Opera|SamsungBrowser|UCBrowser|YaBrowser|GSA|DuckDuckGo|MQQBrowser|Quark|OPT)\//i;
const APPLE_WEBKIT_REGEX = /\bAppleWebKit\//i;
const SAFARI_REGEX = /\bSafari\//i;
const ANDROID_REGEX = /\bAndroid\b/i;
const VERSION_REGEX = /\bVersion\/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?=\s|$)/i;
const MOBILE_REGEX = /\bMobile\//i;

/** 解析 Safari 的 Version 标记，而不是固定的 AppleWebKit 兼容版本。 */
export function detectSafariVersion(userAgent: string): SafariVersion | null {
  if (
    !APPLE_WEBKIT_REGEX.test(userAgent) ||
    !SAFARI_REGEX.test(userAgent) ||
    ANDROID_REGEX.test(userAgent) ||
    otherBrowsers.test(userAgent)
  ) {
    return null;
  }

  const match = userAgent.match(VERSION_REGEX);
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  const patch = match[3] === undefined ? undefined : Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    (patch !== undefined && !Number.isSafeInteger(patch))
  ) {
    return null;
  }

  return patch === undefined ? { major, minor } : { major, minor, patch };
}

/** 仅识别声明为 Mobile Safari 的 UA；不猜测缺少移动标记的 iPad 桌面 UA。 */
export function isSafariMobile(userAgent: string): boolean {
  return MOBILE_REGEX.test(userAgent) && detectSafariVersion(userAgent) !== null;
}
