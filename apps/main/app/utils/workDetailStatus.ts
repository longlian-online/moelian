/** 公共详情将业务不存在与暂时不可用分开，不向 HTML 泄露内部错误。 */
export const getWorkDetailStatus = (
  hasData: boolean,
  error: unknown,
  pending: boolean,
): 200 | 404 | 503 => {
  if (pending) return 200;
  if (extractOrpcErrorStatus(error) === 404) return 404;
  return !error && hasData ? 200 : 503;
};
