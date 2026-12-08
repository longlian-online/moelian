import { detect } from 'jschardet';

const DETECT_SAMPLE_MAX_BYTES = 64 * 1024;
const MIN_DETECT_CONFIDENCE = 0.5;

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16_LE_BOM = [0xff, 0xfe] as const;
const UTF16_BE_BOM = [0xfe, 0xff] as const;

const ENCODING_LABEL_ALIASES: Readonly<Record<string, string>> = {
  ascii: 'utf-8',
  utf8: 'utf-8',
  'utf-8': 'utf-8',
  'utf-16': 'utf-16le',
  'utf-16le': 'utf-16le',
  'utf-16be': 'utf-16be',
  gb2312: 'gb18030',
  gb_2312: 'gb18030',
  'gb_2312-80': 'gb18030',
  gbk: 'gb18030',
  'x-gbk': 'gb18030',
  gb18030: 'gb18030',
  'hz-gb-2312': 'gb18030',
  big5: 'big5',
  'big5-hkscs': 'big5',
  cp950: 'big5',
  shift_jis: 'shift_jis',
  'shift-jis': 'shift_jis',
  sjis: 'shift_jis',
  cp932: 'shift_jis',
  ms932: 'shift_jis',
  'windows-31j': 'shift_jis',
  'euc-jp': 'euc-jp',
  eucjp: 'euc-jp',
  'euc-kr': 'euc-kr',
  euckr: 'euc-kr',
  cp949: 'euc-kr',
  uhc: 'euc-kr',
  ks_c_5601_1987: 'euc-kr',
  'ks_c_5601-1987': 'euc-kr',
};

const CJK_ENCODINGS: ReadonlySet<string> = new Set([
  'gb18030',
  'big5',
  'shift_jis',
  'euc-jp',
  'euc-kr',
  'utf-16le',
  'utf-16be',
]);

export interface DecodedTextResult {
  readonly text: string;
  readonly encoding: string;
  readonly hadBom: boolean;
}

const hasPrefix = (raw: Uint8Array, prefix: ReadonlyArray<number>): boolean =>
  raw.byteLength >= prefix.length && prefix.every((byte, index) => raw[index] === byte);

const normalizeEncodingLabel = (rawLabel: string | null): string | null => {
  if (rawLabel === null) {
    return null;
  }
  const lowered = rawLabel.trim().toLowerCase();
  if (lowered.length === 0) {
    return null;
  }
  return ENCODING_LABEL_ALIASES[lowered] ?? lowered;
};

const tryDecode = (raw: Uint8Array, label: string, fatal: boolean): string | null => {
  try {
    return new TextDecoder(label, { fatal }).decode(raw).normalize('NFC');
  } catch {
    return null;
  }
};

export const decodeBytes = (raw: Uint8Array): DecodedTextResult => {
  if (raw.byteLength === 0) {
    return { text: '', encoding: 'utf-8', hadBom: false };
  }

  if (hasPrefix(raw, UTF8_BOM)) {
    return {
      text: new TextDecoder('utf-8').decode(raw).normalize('NFC'),
      encoding: 'utf-8-bom',
      hadBom: true,
    };
  }
  if (hasPrefix(raw, UTF16_LE_BOM)) {
    return {
      text: new TextDecoder('utf-16le').decode(raw).normalize('NFC'),
      encoding: 'utf-16le',
      hadBom: true,
    };
  }
  if (hasPrefix(raw, UTF16_BE_BOM)) {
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

  const sample =
    raw.byteLength > DETECT_SAMPLE_MAX_BYTES ? raw.subarray(0, DETECT_SAMPLE_MAX_BYTES) : raw;
  const detected = detect(sample);
  const detectedLabel = normalizeEncodingLabel(detected.encoding);

  if (detectedLabel !== null && detected.confidence >= MIN_DETECT_CONFIDENCE) {
    const strictDetected = tryDecode(raw, detectedLabel, true);
    if (strictDetected !== null) {
      return { text: strictDetected, encoding: detectedLabel, hadBom: false };
    }
    const lenientDetected = tryDecode(raw, detectedLabel, false);
    if (lenientDetected !== null) {
      return { text: lenientDetected, encoding: detectedLabel, hadBom: false };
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

// 短字节中文 ZIP 文件名易被统计模型误判为拉丁/西里尔编码，非明确 CJK 命中时优先按 gb18030 -> shift_jis 试解。
export const decodeZipFilename = (raw: Uint8Array): string => {
  if (raw.byteLength === 0) {
    return '';
  }

  const strictUtf8 = tryDecode(raw, 'utf-8', true);
  if (strictUtf8 !== null) {
    return strictUtf8;
  }

  const detected = detect(raw);
  const detectedLabel = normalizeEncodingLabel(detected.encoding);
  if (
    detectedLabel !== null &&
    CJK_ENCODINGS.has(detectedLabel) &&
    detected.confidence >= MIN_DETECT_CONFIDENCE
  ) {
    const strictCjk = tryDecode(raw, detectedLabel, true);
    if (strictCjk !== null) {
      return strictCjk;
    }
  }

  const strictGb = tryDecode(raw, 'gb18030', true);
  if (strictGb !== null) {
    return strictGb;
  }

  const strictShiftJis = tryDecode(raw, 'shift_jis', true);
  if (strictShiftJis !== null) {
    return strictShiftJis;
  }

  if (detectedLabel !== null) {
    const fallbackDetected = tryDecode(raw, detectedLabel, false);
    if (fallbackDetected !== null) {
      return fallbackDetected;
    }
  }

  return new TextDecoder('gb18030').decode(raw).normalize('NFC');
};
