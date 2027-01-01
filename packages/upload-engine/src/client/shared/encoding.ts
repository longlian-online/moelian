import { analyse } from 'chardet';
import type { EncodingName } from 'chardet';

import { hasBytesAt } from '../../core/file-magic.ts';

const DETECT_SAMPLE_MAX_BYTES = 64 * 1024;
const ICU_SHORT_INPUT_CONFIDENCE_FLOOR = 10;
const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16_LE_BOM = [0xff, 0xfe] as const;
const UTF16_BE_BOM = [0xfe, 0xff] as const;

type SupportedCjkEncoding = 'gb18030' | 'shift_jis' | 'big5' | 'euc-jp';

// 面向中文主站（简中为主，混日文或偶发日区/台版旧包），仅接受中日四种编码避免误判西欧或韩文。
const CHARDET_TO_DECODER_LABEL: Partial<Record<EncodingName, SupportedCjkEncoding>> = {
  GB18030: 'gb18030',
  Shift_JIS: 'shift_jis',
  Big5: 'big5',
  'EUC-JP': 'euc-jp',
};

// 同分平局时按国内站务常见优先级决胜。
const CJK_TIE_BREAK_PRIORITY: Readonly<Record<SupportedCjkEncoding, number>> = {
  gb18030: 0,
  shift_jis: 1,
  big5: 2,
  'euc-jp': 3,
};

export interface DecodedTextResult {
  text: string;
  encoding: string;
  hadBom: boolean;
}

const tryDecode = (
  raw: Uint8Array,
  label: string,
  fatal: boolean,
  stream = false,
): string | null => {
  try {
    return new TextDecoder(label, { fatal }).decode(raw, { stream }).normalize('NFC');
  } catch {
    return null;
  }
};

// Shift_JIS 全角假名位于 0x829F–0x82F1 / 0x8340–0x8396，在 GB18030 中落入罕用 GBK/3 扩展区。
// ICU 对 <=10 个双字节字符的短文件名固定返回 confidence=10，按该编码结构区分短 Shift_JIS 与 GB18030。
const hasShiftJisKanaSequence = (bytes: Uint8Array): boolean => {
  for (let index = 0; index + 1 < bytes.byteLength; index += 1) {
    const lead = bytes[index] ?? 0;
    const trail = bytes[index + 1] ?? 0;
    const isHiragana = lead === 0x82 && trail >= 0x9f && trail <= 0xf1;
    const isKatakana = lead === 0x83 && trail >= 0x40 && trail <= 0x96 && trail !== 0x7f;
    if (isHiragana || isKatakana) {
      return true;
    }
    if ((lead >= 0x81 && lead <= 0x9f) || (lead >= 0xe0 && lead <= 0xfc)) {
      index += 1;
    }
  }
  return false;
};

const detectBestCjkEncoding = (
  sample: Uint8Array,
  isTruncated: boolean,
): SupportedCjkEncoding | null => {
  const candidates: Array<{ encoding: SupportedCjkEncoding; confidence: number }> = [];
  for (const match of analyse(sample)) {
    const label = CHARDET_TO_DECODER_LABEL[match.name];
    if (label !== undefined && match.confidence > 0) {
      candidates.push({ encoding: label, confidence: match.confidence });
    }
  }

  candidates.sort(
    (left, right) =>
      right.confidence - left.confidence ||
      CJK_TIE_BREAK_PRIORITY[left.encoding] - CJK_TIE_BREAK_PRIORITY[right.encoding],
  );

  // 超过 64KB 的截断样本末尾可能切在多字节字符中间，必须传 stream: true 防止误淘汰真实编码。
  const validCandidates = candidates.filter(
    (candidate) => tryDecode(sample, candidate.encoding, true, isTruncated) !== null,
  );
  const top = validCandidates[0];
  if (top === undefined) {
    return null;
  }

  if (
    top.confidence <= ICU_SHORT_INPUT_CONFIDENCE_FLOOR &&
    top.encoding === 'gb18030' &&
    validCandidates.some(
      (candidate) => candidate.encoding === 'shift_jis' && candidate.confidence === top.confidence,
    ) &&
    hasShiftJisKanaSequence(sample)
  ) {
    return 'shift_jis';
  }

  return top.encoding;
};

export const decodeBytes = (raw: Uint8Array): DecodedTextResult => {
  if (raw.byteLength === 0) {
    return { text: '', encoding: 'utf-8', hadBom: false };
  }

  if (hasBytesAt(raw, 0, UTF8_BOM)) {
    return {
      text: new TextDecoder('utf-8').decode(raw).normalize('NFC'),
      encoding: 'utf-8-bom',
      hadBom: true,
    };
  }
  if (hasBytesAt(raw, 0, UTF16_LE_BOM)) {
    return {
      text: new TextDecoder('utf-16le').decode(raw).normalize('NFC'),
      encoding: 'utf-16le',
      hadBom: true,
    };
  }
  if (hasBytesAt(raw, 0, UTF16_BE_BOM)) {
    return {
      text: new TextDecoder('utf-16be').decode(raw).normalize('NFC'),
      encoding: 'utf-16be',
      hadBom: true,
    };
  }

  const strictUtf8 = tryDecode(raw, 'utf-8', true);
  if (strictUtf8 !== null) {
    return { text: strictUtf8, encoding: 'utf-8', hadBom: false };
  }

  const isTruncated = raw.byteLength > DETECT_SAMPLE_MAX_BYTES;
  const sample = isTruncated ? raw.subarray(0, DETECT_SAMPLE_MAX_BYTES) : raw;
  const detected = detectBestCjkEncoding(sample, isTruncated);
  if (detected !== null) {
    const decoded = tryDecode(raw, detected, true) ?? tryDecode(raw, detected, false);
    if (decoded !== null) {
      return { text: decoded, encoding: detected, hadBom: false };
    }
  }

  const strictGb = tryDecode(raw, 'gb18030', true);
  if (strictGb !== null) {
    return { text: strictGb, encoding: 'gb18030', hadBom: false };
  }

  return {
    text: new TextDecoder('gb18030').decode(raw).normalize('NFC'),
    encoding: 'gb18030',
    hadBom: false,
  };
};

export const decodeZipFilename = (raw: Uint8Array): string => {
  if (raw.byteLength === 0) {
    return '';
  }

  const strictUtf8 = tryDecode(raw, 'utf-8', true);
  if (strictUtf8 !== null) {
    return strictUtf8;
  }

  const detected = detectBestCjkEncoding(raw, false);
  if (detected !== null) {
    const strictDetected = tryDecode(raw, detected, true);
    if (strictDetected !== null) {
      return strictDetected;
    }
  }

  return (
    tryDecode(raw, 'gb18030', true) ??
    tryDecode(raw, 'shift_jis', true) ??
    new TextDecoder('gb18030').decode(raw).normalize('NFC')
  );
};
