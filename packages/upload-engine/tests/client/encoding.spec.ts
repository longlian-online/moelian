import { describe, expect, it } from 'vitest';

import { decodeBytes, decodeZipFilename } from '../../src/client/shared/encoding.ts';
import { encodeUtf16LeWithBom } from '../fixtures/synthetic-builders.ts';

const buildOversizedMidCharSample = (
  unitBytes: ReadonlyArray<number>,
  expectedUnit: string,
): { raw: Uint8Array; expectedPrefix: string } => {
  // 1 字节 ASCII 偏移使第 65536 字节恰好落在双字节字符首字节上。
  const repeatCount = Math.ceil((64 * 1024 + 32) / unitBytes.length);
  const raw = new Uint8Array(1 + repeatCount * unitBytes.length);
  raw[0] = 0x0a;
  for (let index = 0; index < repeatCount; index += 1) {
    raw.set(unitBytes, 1 + index * unitBytes.length);
  }
  return { raw, expectedPrefix: `\n${expectedUnit}` };
};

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

describe('client CJK encoding pipeline', () => {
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

  it('decodes BOM-less GB18030 (including mixed Chinese/Japanese), Big5, Shift-JIS, and EUC-JP text bytes', () => {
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

    // Big5: "這是一個繁體中文測試段落，用來確認編碼辨識結果。"
    const big5Bytes = new Uint8Array([
      0xb3, 0x6f, 0xac, 0x4f, 0xa4, 0x40, 0xad, 0xd3, 0xc1, 0x63, 0xc5, 0xe9, 0xa4, 0xa4, 0xa4,
      0xe5, 0xb4, 0xfa, 0xb8, 0xd5, 0xac, 0x71, 0xb8, 0xa8, 0xa1, 0x41, 0xa5, 0xce, 0xa8, 0xd3,
      0xbd, 0x54, 0xbb, 0x7b, 0xbd, 0x73, 0xbd, 0x58, 0xbf, 0xeb, 0xc3, 0xd1, 0xb5, 0xb2, 0xaa,
      0x47, 0xa1, 0x43,
    ]);
    const decodedBig5 = decodeBytes(big5Bytes);
    expect(decodedBig5.text).toBe('這是一個繁體中文測試段落，用來確認編碼辨識結果。');
    expect(decodedBig5.encoding).toBe('big5');
    expect(decodedBig5.hadBom).toBe(false);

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

    // EUC-JP: "こんにちは、日本語のテストです。"
    const eucJpBytes = new Uint8Array([
      0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4, 0xcf, 0xa1, 0xa2, 0xc6, 0xfc, 0xcb,
      0xdc, 0xb8, 0xec, 0xa4, 0xce, 0xa5, 0xc6, 0xa5, 0xb9, 0xa5, 0xc8, 0xa4, 0xc7, 0xa4, 0xb9,
      0xa1, 0xa3,
    ]);
    const decodedEucJp = decodeBytes(eucJpBytes);
    expect(decodedEucJp.text).toBe('こんにちは、日本語のテストです。');
    expect(decodedEucJp.encoding).toBe('euc-jp');
    expect(decodedEucJp.hadBom).toBe(false);

    // GB18030 简中混排日文原文: "第一章 她轻声说道：「こんにちは，ありがとう」然后转身离开。"
    const mixedGbBytes = new Uint8Array([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xcb, 0xfd, 0xc7, 0xe1, 0xc9, 0xf9, 0xcb, 0xb5,
      0xb5, 0xc0, 0xa3, 0xba, 0xa1, 0xb8, 0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4,
      0xcf, 0xa3, 0xac, 0xa4, 0xa2, 0xa4, 0xea, 0xa4, 0xac, 0xa4, 0xc8, 0xa4, 0xa6, 0xa1, 0xb9,
      0xc8, 0xbb, 0xba, 0xf3, 0xd7, 0xaa, 0xc9, 0xed, 0xc0, 0xeb, 0xbf, 0xaa, 0xa1, 0xa3,
    ]);
    const decodedMixed = decodeBytes(mixedGbBytes);
    expect(decodedMixed.text).toBe('第一章 她轻声说道：「こんにちは，ありがとう」然后转身离开。');
    expect(decodedMixed.encoding).toBe('gb18030');
    expect(decodedMixed.hadBom).toBe(false);
  });

  it('decodes short raw GB18030 and Shift-JIS ZIP filenames without garbled characters', () => {
    const shortGbFilename = new Uint8Array([
      0x39, 0x39, 0x39, 0x50, 0x2d, 0xba, 0xfa, 0xcc, 0xd2, 0x2e, 0x6a, 0x70, 0x67,
    ]);
    expect(decodeZipFilename(shortGbFilename)).toBe('999P-胡桃.jpg');

    // Shift-JIS: "01_こんにちは.jpg"
    const sjisFilename = new Uint8Array([
      0x30, 0x31, 0x5f, 0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd, 0x2e, 0x6a,
      0x70, 0x67,
    ]);
    expect(decodeZipFilename(sjisFilename)).toBe('01_こんにちは.jpg');
    expect(decodeZipFilename(new Uint8Array())).toBe('');
  });

  it('decodes >64KB Shift-JIS and Big5 text even when the 64KB sample cuts mid-character', () => {
    // Shift-JIS: "こんにちは世界、"（16 字节，偶数字节，经 1 字节前缀后必在 65536 处切破双字节字符）
    const sjisUnit = [
      0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd, 0x90, 0xa2, 0x8a, 0x45, 0x81,
      0x41,
    ];
    const sjisLong = buildOversizedMidCharSample(sjisUnit, 'こんにちは世界、');
    const decodedSjis = decodeBytes(sjisLong.raw);
    expect(decodedSjis.encoding).toBe('shift_jis');
    expect(decodedSjis.text.startsWith(sjisLong.expectedPrefix)).toBe(true);

    // Big5: "這是一個繁體測試"（16 字节，经 1 字节前缀后必在 65536 处切破双字节字符）
    const big5Unit = [
      0xb3, 0x6f, 0xac, 0x4f, 0xa4, 0x40, 0xad, 0xd3, 0xc1, 0x63, 0xc5, 0xe9, 0xb4, 0xfa, 0xb8,
      0xd5,
    ];
    const big5Long = buildOversizedMidCharSample(big5Unit, '這是一個繁體測試');
    const decodedBig5 = decodeBytes(big5Long.raw);
    expect(decodedBig5.encoding).toBe('big5');
    expect(decodedBig5.text.startsWith(big5Long.expectedPrefix)).toBe(true);
  });
});
