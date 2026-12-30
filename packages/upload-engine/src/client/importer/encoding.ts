/**
 * 零依赖轻量 CJK 文本与 ZIP 文件名编码检测/解码模块。
 * 支持 UTF-8/BOM、UTF-16 LE/BE、GB18030、Shift_JIS、Big5、EUC-JP 与 EUC-KR，并统一归一化为 NFC。
 */

const DETECT_SAMPLE_MAX_BYTES = 64 * 1024;

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16_LE_BOM = [0xff, 0xfe] as const;
const UTF16_BE_BOM = [0xfe, 0xff] as const;

const CJK_CANDIDATES = ['gb18030', 'shift_jis', 'big5', 'euc-jp', 'euc-kr'] as const;
type CjkCandidateEncoding = (typeof CJK_CANDIDATES)[number];

/** 将字符集字符串转为 Unicode 码点集合，用于高频字符查表评分。 */
const toCodePointSet = (chars: string): ReadonlySet<number> =>
  new Set(Array.from(chars, (ch) => ch.codePointAt(0) ?? 0));

const COMMON_CJK_PUNCTUATION: ReadonlySet<number> = toCodePointSet(
  '，。！？；：、（）《》「」『』【】…—　·“”‘’',
);

// 覆盖常见简繁体高频汉字，用于在多组 CJK 编码同时合法解码时区分真文本与生僻字乱码。
const COMMON_HAN_CHARS: ReadonlySet<number> = toCodePointSet(
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严' +
    '這為說時來會對開經進著動實兩體機當點從業現樣與關學發見長問無話書讀寫們個還氣愛夢戀誰裡邊頭節傳圖東車門畫電終場測統檢視語戲覺願歡響聽讓過給張萬億總雙處處聲邊遠近輕紅藍綠黑白風雨雪月星夜晨晚春夏秋冬',
);

// 覆盖现代韩语高频音节，防止 GB18030 的 0xB0-0xC8 汉字区被 EUC-KR 误判为生僻谚文。
const COMMON_HANGUL_SYLLABLES: ReadonlySet<number> = toCodePointSet(
  '이다는은가를을에의하고서로한인기어아사지요습니안녕세국테스트입합되있수것들그보주말일시간람계전후중대소신구장화편권회제번본문글자도위래내외상하좌우남북동서춘추목금토여모부형매친우애연리명칭표제목차서론결',
);

export interface DecodedTextResult {
  text: string;
  encoding: string;
  hadBom: boolean;
}

/** 检查原始字节数组是否以指定 BOM 前缀开头。 */
const hasPrefix = (raw: Uint8Array, prefix: ReadonlyArray<number>): boolean =>
  raw.byteLength >= prefix.length && prefix.every((byte, index) => raw[index] === byte);

/** 按指定编码尝试解码并归一化 NFC，fatal 模式下遇非法字节序列返回 null。 */
const tryDecode = (raw: Uint8Array, label: string, fatal: boolean): string | null => {
  try {
    return new TextDecoder(label, { fatal }).decode(raw).normalize('NFC');
  } catch {
    return null;
  }
};

/**
 * 对候选 CJK 编码的解码结果进行字符分布评分，抑制乱码、控制字符与谚文/汉字异常混排。
 * 分数越高表示越贴合自然中日韩文本特征，供 detectBestCjkEncoding 择优。
 */
const scoreDecodedText = (text: string): number => {
  let score = 0;
  let hanCount = 0;
  let hangulCount = 0;

  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d || (cp >= 0x20 && cp <= 0x7e)) {
      score += 0.5;
    } else if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0xfffd) {
      score -= 20;
    } else if (cp >= 0xe000 && cp <= 0xf8ff) {
      score -= 15;
    } else if ((cp >= 0x3040 && cp <= 0x309f) || (cp >= 0x30a0 && cp <= 0x30ff)) {
      score += 5;
    } else if (cp >= 0xac00 && cp <= 0xd7af) {
      hangulCount += 1;
      score += COMMON_HANGUL_SYLLABLES.has(cp) ? 3.5 : 0.5;
    } else if (COMMON_CJK_PUNCTUATION.has(cp)) {
      score += 4;
    } else if (COMMON_HAN_CHARS.has(cp)) {
      hanCount += 1;
      score += 4;
    } else if (cp >= 0x4e00 && cp <= 0x9fff) {
      hanCount += 1;
      score += 2;
    } else if (cp >= 0xff61 && cp <= 0xff9f) {
      score -= 4;
    } else if (
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x2500 && cp <= 0x257f) ||
      (cp >= 0x0080 && cp <= 0x04ff) ||
      (cp >= 0xf900 && cp <= 0xfaff)
    ) {
      score -= 3;
    }
  }

  // GB18030 汉字字节落在 EUC-KR 谚文+汉字混排区间，真韩语文本极少与生僻汉字高频交错。
  if (hangulCount > 0 && hanCount > 0) {
    score -= Math.min(hangulCount, hanCount) * 4;
  }

  return score;
};

/** 遍历候选 CJK 编码执行严格解码并按评分选出最佳匹配，均非法时返回 null。 */
const detectBestCjkEncoding = (sample: Uint8Array): CjkCandidateEncoding | null => {
  let bestEncoding: CjkCandidateEncoding | null = null;
  let bestScore = -Infinity;

  for (const candidate of CJK_CANDIDATES) {
    const decoded = tryDecode(sample, candidate, true);
    if (decoded === null) {
      continue;
    }
    const score = scoreDecodedText(decoded);
    if (score > bestScore) {
      bestScore = score;
      bestEncoding = candidate;
    }
  }
  return bestEncoding;
};

/**
 * 解码未知编码的文本字节流并返回文本、识别编码及是否带 BOM（结果统一 NFC）。
 * 按 BOM → 严格 UTF-8 → 前 64KB CJK 启发式择优 → GB18030 兜底的顺序解析。
 */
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
  const detected = detectBestCjkEncoding(sample);
  if (detected !== null) {
    const strictFull = tryDecode(raw, detected, true);
    if (strictFull !== null) {
      return { text: strictFull, encoding: detected, hadBom: false };
    }
    const lenientFull = tryDecode(raw, detected, false);
    if (lenientFull !== null) {
      return { text: lenientFull, encoding: detected, hadBom: false };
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

/**
 * 解码 ZIP 条目的原始文件名字节，兼容 Windows GBK 与日文 Shift_JIS 老压缩包。
 * 按严格 UTF-8 → CJK 择优 → GB18030 / Shift_JIS 顺序还原并归一化为 NFC。
 */
export const decodeZipFilename = (raw: Uint8Array): string => {
  if (raw.byteLength === 0) {
    return '';
  }

  const strictUtf8 = tryDecode(raw, 'utf-8', true);
  if (strictUtf8 !== null) {
    return strictUtf8;
  }

  const detected = detectBestCjkEncoding(raw);
  if (detected !== null) {
    const strictDetected = tryDecode(raw, detected, true);
    if (strictDetected !== null) {
      return strictDetected;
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

  return new TextDecoder('gb18030').decode(raw).normalize('NFC');
};
