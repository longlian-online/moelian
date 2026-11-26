import type { H3Event } from 'h3';
import { setResponseStatus } from 'h3';

import { BusinessException } from '#server/types/business_exception';

const rejectBody = (event: H3Event, status: 413 | 415, message: string): never => {
  // 可能还有未读取的请求体，发送错误响应后关闭 HTTP/1 连接。
  if (!event.web && event.node.req.httpVersionMajor === 1) {
    setHeader(event, 'Connection', 'close');
  }
  setResponseStatus(event, status);
  throw new BusinessException(status, message);
};

export const readBoundedJson = async (event: H3Event, maxBytes: number): Promise<unknown> => {
  const contentType = getHeader(event, 'content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  const encoding = getHeader(event, 'content-encoding')?.trim().toLowerCase();
  if (contentType !== 'application/json' || (encoding && encoding !== 'identity')) {
    rejectBody(event, 415, '仅接受 JSON 文本，不支持上传文件或压缩请求');
  }

  const tooLarge = () => rejectBody(event, 413, '请求内容过大');
  if (Number(getHeader(event, 'content-length')) > maxBytes) tooLarge();

  const webBody =
    event.web?.request?.body ??
    (event._requestBody === undefined ? undefined : new Response(event._requestBody).body);
  // Node 流超限时停止迭代，保留连接以便返回 413 响应。
  const body = webBody ?? event.node.req.iterator({ destroyOnReturn: false });
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for await (const part of body) {
    const chunk: unknown = part;
    if (!(chunk instanceof Uint8Array)) throw new TypeError('请求流未返回字节数据');
    size += chunk.byteLength;
    if (size > maxBytes) tooLarge();
    chunks.push(chunk);
  }

  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)),
    );
  } catch {
    setResponseStatus(event, 400);
    throw new BusinessException(400, '请求内容不是有效的 UTF-8 JSON');
  }
};
