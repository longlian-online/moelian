// oxlint-disable-next-line no-control-regex -- XML 1.0 规范要求剥离非法 C0 控制字符与非字符。
const XML_INVALID_CHARS_RE = /[\u0000-\u0008\v\f\u000E-\u001F\uFFFE\uFFFF]/g;

const XML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  '"': '&quot;',
  "'": '&apos;',
};

export const stripInvalidXmlChars = (value: string): string =>
  value.replace(XML_INVALID_CHARS_RE, '');

export const escapeXml = (value: string): string =>
  stripInvalidXmlChars(value).replace(/[<>&'"]/g, (ch) => XML_ESCAPE_MAP[ch] ?? ch);
