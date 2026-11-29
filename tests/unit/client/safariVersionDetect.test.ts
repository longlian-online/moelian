import { describe, expect, it } from 'vitest';

import { detectSafariVersion, isSafariMobile } from '~/utils/safariVersionDetect';
import type { SafariVersion } from '~/utils/safariVersionDetect';

const mobileSafari = (version = '27.2') =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
const desktopSafari =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';

describe('Safari 版本解析', () => {
  it.each<{ token: string; expected: SafariVersion }>([
    { token: '27.0', expected: { major: 27, minor: 0 } },
    { token: '27.0.1', expected: { major: 27, minor: 0, patch: 1 } },
    { token: '27.2', expected: { major: 27, minor: 2 } },
    { token: '27.10', expected: { major: 27, minor: 10 } },
    { token: '26.6.1', expected: { major: 26, minor: 6, patch: 1 } },
    { token: '27', expected: { major: 27, minor: 0 } },
  ])('解析 Version/$token，而非冻结的系统和引擎版本', ({ token, expected }) => {
    expect(detectSafariVersion(mobileSafari(token))).toEqual(expected);
  });

  it('版本解析不局限于移动 Safari', () => {
    expect(detectSafariVersion(desktopSafari)).toEqual({ major: 27, minor: 2 });
  });

  it.each(['invalid', '27.beta', '-27.2', '27.2.1.4', '9007199254740992.0'])(
    '不接受不完整或无效的版本 %s',
    (token) => expect(detectSafariVersion(mobileSafari(token))).toBeNull(),
  );

  it.each([
    '',
    mobileSafari().replace('Version/27.2 ', ''),
    mobileSafari().replace('AppleWebKit/605.1.15 ', ''),
    mobileSafari().replace('Safari/604.1', ''),
  ])('缺少 Safari 身份或版本信息时返回 null：%s', (userAgent) => {
    expect(detectSafariVersion(userAgent)).toBeNull();
  });

  it.each([
    'Chrome',
    'Chromium',
    'CriOS',
    'Firefox',
    'FxiOS',
    'Edg',
    'Edge',
    'EdgA',
    'EdgiOS',
    'OPR',
    'OPiOS',
    'Opera',
    'SamsungBrowser',
    'UCBrowser',
    'YaBrowser',
    'GSA',
    'DuckDuckGo',
    'MQQBrowser',
    'Quark',
    'OPT',
  ])('即便含 Version 和 Safari 标记也排除 %s', (browser) => {
    const userAgent = `${mobileSafari()} ${browser}/140.0`;
    expect(detectSafariVersion(userAgent)).toBeNull();
    expect(isSafariMobile(userAgent)).toBe(false);
  });
});

describe('Mobile Safari 识别', () => {
  it('识别 iPhone Safari', () => {
    expect(isSafariMobile(mobileSafari())).toBe(true);
  });

  it('识别明确带 Mobile 标记的 iPad Safari', () => {
    const userAgent = mobileSafari().replace('iPhone; CPU iPhone OS', 'iPad; CPU OS');
    expect(isSafariMobile(userAgent)).toBe(true);
  });

  it('识别采用 Macintosh 平台但保留 Mobile 标记的 Safari', () => {
    const userAgent = desktopSafari.replace('Safari/605.1.15', 'Mobile/15E148 Safari/605.1.15');
    expect(isSafariMobile(userAgent)).toBe(true);
  });

  it('不把缺少 Mobile 标记的 Mac 或 iPad 桌面 UA 猜成移动 Safari', () => {
    expect(isSafariMobile(desktopSafari)).toBe(false);
  });

  it('不把带 Safari 和 Version 标记的 Android 浏览器当成 Mobile Safari', () => {
    const userAgent = mobileSafari().replace(
      'iPhone; CPU iPhone OS 18_7 like Mac OS X',
      'Linux; Android 16',
    );
    expect(detectSafariVersion(userAgent)).toBeNull();
    expect(isSafariMobile(userAgent)).toBe(false);
  });

  it('不对通常缺少 Safari 和 Version 标记的 WKWebView 应用补丁', () => {
    const userAgent = mobileSafari().replace('Version/27.2 ', '').replace(' Safari/604.1', '');
    expect(isSafariMobile(userAgent)).toBe(false);
  });

  it('不依赖 UA 标记的大小写', () => {
    expect(isSafariMobile(mobileSafari().toLowerCase())).toBe(true);
  });
});
