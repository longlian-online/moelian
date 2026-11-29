import type { H3Event } from 'h3';
import { setResponseStatus } from 'h3';

import { BusinessException } from '#server/types/business_exception';
import { ErrorMap } from '#shared/errors';
import type { BusinessErrorDefinition } from '#shared/errors';

const rejectBody = (event: H3Event, status: 413 | 415, error: BusinessErrorDefinition): never => {
  // 可能还有未读取的请求体，发送错误响应后关闭 HTTP/1 连接。
  if (!event.web && event.node.req.httpVersionMajor === 1) {
    setHeader(event, 'Connection', 'close');
  }
  setResponseStatus(event, status);
  throw new BusinessException(error.code, error.message);
};

export const readBoundedJson = async (event: H3Event, maxBytes: number): Promise<unknown> => {
  const contentType = getHeader(event, 'content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  const encoding = getHeader(event, 'content-encoding')?.trim().toLowerCase();
  if (contentType !== 'application/json' || (encoding && encoding !== 'identity')) {
    rejectBody(event, 415, ErrorMap.UNSUPPORTED_MEDIA_TYPE);
  }

  const tooLarge = () => rejectBody(event, 413, ErrorMap.PAYLOAD_TOO_LARGE);
  if (Number(getHeader(event, 'content-length')) > maxBytes) tooLarge();

  // 直接读取原始请求流。此端点的上游不能先解析或缓冲请求体。
  // Node 流超限时停止迭代，保留连接以便返回 413 响应。
  const request = event.web?.request;
  const body = request ? request.body : event.node.req.iterator({ destroyOnReturn: false });
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for await (const part of body ?? []) {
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
    throw new BusinessException(ErrorMap.PARAMS_ERROR.code, '请求内容不是有效的 UTF-8 JSON');
  }
};
