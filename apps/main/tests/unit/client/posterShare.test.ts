// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'vue/compiler-sfc';

import {
  canSharePosterImage,
  createPosterFileName,
  createPosterImageFile,
  sharePosterImageFile,
} from '~/utils/posterCanvas';

const HEADER_ACTIONS_RE = /<div class="share-header-actions">([\s\S]*?)<\/div>\s*<\/div>/;
const BOTTOM_ACTIONS_RE = /<div v-if="canSystemShare" class="share-actions">([\s\S]*?)<\/div>/;

const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share');
const originalCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare');

const setNavigatorProp = (key: 'share' | 'canShare', value: unknown) => {
  Object.defineProperty(navigator, key, {
    configurable: true,
    writable: true,
    value,
  });
};

afterEach(() => {
  if (originalShare) {
    Object.defineProperty(navigator, 'share', originalShare);
  } else {
    Reflect.deleteProperty(navigator, 'share');
  }
  if (originalCanShare) {
    Object.defineProperty(navigator, 'canShare', originalCanShare);
  } else {
    Reflect.deleteProperty(navigator, 'canShare');
  }
  vi.restoreAllMocks();
});

describe('海报图片系统分享', () => {
  it('清理文件名中的非法字符', () => {
    expect(createPosterFileName('雨夜:来信/第1卷?', '分享海报')).toBe(
      '雨夜-来信-第1卷--分享海报.png',
    );
  });

  it('根据 navigator.share 与 canShare 准确判断是否支持分享图片', () => {
    setNavigatorProp('share', undefined);
    setNavigatorProp('canShare', undefined);
    expect(canSharePosterImage()).toBe(false);

    const share = vi.fn<(data?: ShareData) => Promise<void>>().mockResolvedValue(undefined);
    const canShare = vi.fn<(data?: ShareData) => boolean>().mockReturnValue(false);
    setNavigatorProp('share', share);
    setNavigatorProp('canShare', canShare);
    expect(canSharePosterImage()).toBe(false);

    canShare.mockReturnValue(true);
    expect(canSharePosterImage()).toBe(true);
    expect(canShare).toHaveBeenLastCalledWith({
      files: [expect.objectContaining({ type: 'image/png' })],
    });
  });

  it('从画布生成 PNG 海报 File 并只通过 files 调用系统分享', async () => {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png-bytes'], { type: 'image/png' }));
    });

    const file = await createPosterImageFile(canvas, '终将成为你', '分享海报');
    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe('终将成为你-分享海报.png');
    expect(file?.type).toBe('image/png');
    if (!file) throw new Error('expected poster file');

    const share = vi.fn<(data?: ShareData) => Promise<void>>().mockResolvedValue(undefined);
    const canShare = vi.fn<(data?: ShareData) => boolean>().mockReturnValue(true);
    setNavigatorProp('share', share);
    setNavigatorProp('canShare', canShare);

    expect(await sharePosterImageFile(file)).toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ files: [file] });
  });

  it('用户取消分享返回 aborted，不支持文件分享时返回 unsupported', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'poster.png', { type: 'image/png' });
    const abortError = new DOMException('cancelled', 'AbortError');
    const share = vi.fn<(data?: ShareData) => Promise<void>>().mockRejectedValue(abortError);
    const canShare = vi.fn<(data?: ShareData) => boolean>().mockReturnValue(true);
    setNavigatorProp('share', share);
    setNavigatorProp('canShare', canShare);

    expect(await sharePosterImageFile(file)).toBe('aborted');

    canShare.mockReturnValue(false);
    expect(await sharePosterImageFile(file)).toBe('unsupported');
  });

  it('下载海报与分享链接图标按钮位于顶部标题栏，底部仅保留系统分享按钮', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, '../../../app/components/common/ShareCard.vue'),
      'utf8',
    );
    const template = parse(source).descriptor.template?.content ?? '';

    const headerMatch = template.match(HEADER_ACTIONS_RE);
    const actionsMatch = template.match(BOTTOM_ACTIONS_RE);
    expect(headerMatch?.[1]).toContain('icon="mdi:download"');
    expect(headerMatch?.[1]).toContain('icon="mdi:link-variant"');
    expect(headerMatch?.[1]).toContain('icon="mdi:close"');

    expect(actionsMatch?.[1]).toContain('系统分享');
    expect(actionsMatch?.[1]).not.toContain('下载海报');
    expect(actionsMatch?.[1]).not.toContain('分享链接');
  });
});
