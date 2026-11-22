import type { MaybeRefOrGetter } from 'vue';

import type { UseFetchOptions } from '#app';
import { useNuxtApp } from '#app';
import { useFetch } from '#imports';
import { ErrorMap } from '~/shared/errors';
import type { ApiResponse } from '~/shared/types/api';

function isApiResponse(value: unknown): value is ApiResponse<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof value.code === 'number' &&
    'message' in value &&
    typeof value.message === 'string'
  );
}

// 导出 useApiFetch 函数
export function useApiFetch<T = unknown>(
  url: MaybeRefOrGetter<string>,
  options: UseFetchOptions<ApiResponse<T>> = {},
) {
  const { $tip } = useNuxtApp();
  const defaults: UseFetchOptions<ApiResponse<T>> = {
    async onResponse({ response }) {
      const payload: unknown = response._data;
      if (isApiResponse(payload) && payload.code !== 0) {
        if (payload.code === ErrorMap.UNAUTHORIZED.code) {
          await navigateTo('/login');
          return;
        }
        $tip(payload.message, {
          color: 'error',
          icon: 'mdi-alert-circle',
        });
        throw new Error(payload.message || '未知业务错误');
      }
    },
    onResponseError({ error }) {
      const errorMessage =
        error?.message && error.message.length > 0 ? error.message : '网络请求失败，请稍后重试。';
      $tip(errorMessage, { color: 'error', icon: 'mdi-alert-circle' });
    },
  };
  return useFetch<ApiResponse<T>>(url, { ...defaults, ...options });
}
