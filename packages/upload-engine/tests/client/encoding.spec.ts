import { describe, expect, it } from 'vitest';

import { decodeBytes, decodeZipFilename } from '../../src/client/encoding.ts';
import { encodeUtf16LeWithBom } from '../fixtures/synthetic-builders.ts';

const encodeUtf16BeWithBom = (text: string): Uint8Array => {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < text.length; index += 1) {
    view.setUint16(2 + index * 2, text.charCodeAt(index), false);
  }
  return bytes;
};

describe('client encoding pipeline', () => {
  it('handles empty bytes and UTF-8 with or without BOM', () => {
    expect(decodeBytes(new Uint8Array())).toEqual({
      text: '',
      encoding: 'utf-8',
      hadBom: false,
    });

    const utf8Plain = new TextEncoder().encode('第一章 序幕');
    expect(decodeBytes(utf8Plain)).toEqual({
      text: '第一章 序幕',
      encoding: 'utf-8',
      hadBom: false,
    });

    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8Plain]);
    expect(decodeBytes(utf8Bom)).toEqual({
      text: '第一章 序幕',
      encoding: 'utf-8-bom',
      hadBom: true,
    });
  });

  it('decodes UTF-16 LE and UTF-16 BE with BOM and normalizes NFD to NFC', () => {
    const sample = '第一章\r\n\u3000\u3000吸血鬼小姐的终极修罗场';
    expect(decodeBytes(encodeUtf16LeWithBom(sample))).toEqual({
      text: sample,
      encoding: 'utf-16le',
      hadBom: true,
    });

    expect(decodeBytes(encodeUtf16BeWithBom(sample))).toEqual({
      text: sample,
      encoding: 'utf-16be',
      hadBom: true,
    });

    const nfdJapanese = new TextEncoder().encode('くす\u3099しろ');
    expect(decodeBytes(nfdJapanese).text).toBe('くずしろ');
    expect(decodeZipFilename(nfdJapanese)).toBe('くずしろ');
  });

  it('decodes BOM-less GB18030 and Shift-JIS text bytes', () => {
    // GB18030: "第一章 终极修罗场测试文本，包含足够多中文字符用于统计检测。"
    const gbBytes = new Uint8Array([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xd6, 0xd5, 0xbc, 0xab, 0xd0, 0xde, 0xc2, 0xde,
      0xb3, 0xa1, 0xb2, 0xe2, 0xca, 0xd4, 0xce, 0xc4, 0xb1, 0xbe, 0xa3, 0xac, 0xb0, 0xfc, 0xba,
      0xac, 0xd7, 0xe3, 0xb9, 0xbb, 0xb6, 0xe0, 0xd6, 0xd0, 0xce, 0xc4, 0xd7, 0xd6, 0xb7, 0xfb,
      0xd3, 0xc3, 0xd3, 0xda, 0xcd, 0xb3, 0xbc, 0xc6, 0xbc, 0xec, 0xb2, 0xe2, 0xa1, 0xa3,
    ]);
    const decodedGb = decodeBytes(gbBytes);
    expect(decodedGb.text).toBe('第一章 终极修罗场测试文本，包含足够多中文字符用于统计检测。');
    expect(decodedGb.encoding).toBe('gb18030');
    expect(decodedGb.hadBom).toBe(false);

    // Shift-JIS: "こんにちは世界、これはシフトジスのテスト文字列です。"
    const sjisBytes = new Uint8Array([
      0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd, 0x90, 0xa2, 0x8a, 0x45, 0x81,
      0x41, 0x82, 0xb1, 0x82, 0xea, 0x82, 0xcd, 0x83, 0x56, 0x83, 0x74, 0x83, 0x67, 0x83, 0x57,
      0x83, 0x58, 0x82, 0xcc, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x95, 0xb6, 0x8e, 0x9a, 0x97,
      0xf1, 0x82, 0xc5, 0x82, 0xb7, 0x81, 0x42,
    ]);
    const decodedSjis = decodeBytes(sjisBytes);
    expect(decodedSjis.text).toBe('こんにちは世界、これはシフトジスのテスト文字列です。');
    expect(decodedSjis.encoding).toBe('shift_jis');
    expect(decodedSjis.hadBom).toBe(false);
  });

  it('decodes short raw GB18030 ZIP filename 999P-胡桃.jpg without garbled characters', () => {
    const shortGbFilename = new Uint8Array([
      0x39, 0x39, 0x39, 0x50, 0x2d, 0xba, 0xfa, 0xcc, 0xd2, 0x2e, 0x6a, 0x70, 0x67,
    ]);
    expect(decodeZipFilename(shortGbFilename)).toBe('999P-胡桃.jpg');
    expect(decodeZipFilename(new Uint8Array())).toBe('');
  });
});
