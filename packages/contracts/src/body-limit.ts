import { defineMeta, ProcedureContract } from '@orpc/contract';
import type { RouterContract } from '@orpc/contract';
import { getOpenAPIMeta } from '@orpc/openapi';

export interface BodyLimitMeta {
  readonly maxBytes: number;
  readonly strict?: boolean;
}

export interface BoundedJsonRoute {
  readonly path: string;
  readonly method: string;
  readonly maxBytes: number;
  readonly strict?: boolean;
}

export const [bodyLimit, getBodyLimitMeta] = defineMeta(
  'bodyLimit',
  (incoming: BodyLimitMeta, current) => ({ ...current, ...incoming }),
);

const visitRouter = (
  node: RouterContract,
  segments: ReadonlyArray<string>,
  routes: Array<BoundedJsonRoute>,
): void => {
  if (node instanceof ProcedureContract) {
    const limit = getBodyLimitMeta(node);
    if (!limit) return;

    const openApi = getOpenAPIMeta(node);
    if (!openApi?.path || !openApi.method) {
      const label = segments.join('.') || '<root>';
      throw new Error(`限流路由契约 ${label} 缺少 OpenAPI method 或 path 元数据`);
    }

    routes.push({
      path: openApi.path,
      method: openApi.method,
      maxBytes: limit.maxBytes,
      strict: limit.strict ?? true,
    });
    return;
  }

  for (const [key, child] of Object.entries(node)) {
    visitRouter(child, [...segments, key], routes);
  }
};

export const collectBoundedJsonRoutes = (
  router: RouterContract,
): ReadonlyArray<BoundedJsonRoute> => {
  const routes: Array<BoundedJsonRoute> = [];
  visitRouter(router, [], routes);
  return routes;
};
