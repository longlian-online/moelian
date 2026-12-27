import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { resolveApiEndpoint } from '#shared/utils/api-endpoint';
import { publicContract } from '@moelian/contracts/public';

const SERVER_PUBLIC_API_TIMEOUT_MS = 5_000;

/** 构造主站服务端无凭据公开 API 客户端，严格仅消费 `@moelian/contracts/public`。 */
export const createServerPublicApiClient = (
  rawBaseUrl: string,
): ContractRouterClient<typeof publicContract> => {
  const endpoint = resolveApiEndpoint(rawBaseUrl);

  return createORPCClient(
    new OpenAPILink(publicContract, {
      ...(endpoint.origin !== undefined ? { origin: endpoint.origin } : {}),
      url: endpoint.url,
      fetch: (requestUrl, init) => {
        const timeoutSignal = AbortSignal.timeout(SERVER_PUBLIC_API_TIMEOUT_MS);
        const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
        return globalThis.fetch(requestUrl, { ...init, credentials: 'omit', signal });
      },
    }),
  );
};
