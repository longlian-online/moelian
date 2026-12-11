import type { ErrorMap } from '@orpc/contract';
import { COMMON_ERROR_STATUS_MAP } from '@orpc/openapi';

import {
  AUTH_ERROR_SPECS,
  COMMON_ERROR_SPECS,
  DOMAIN_ERROR_SPECS,
  PUBLIC_ERROR_SPECS,
} from './common/error-specs.ts';
import type { AppErrorCode, CommonErrorCode, DomainErrorCode } from './common/error-specs.ts';

export type { AppErrorCode, CommonErrorCode, DomainErrorCode } from './common/error-specs.ts';

export const PUBLIC_ERRORS = PUBLIC_ERROR_SPECS satisfies ErrorMap;
export const AUTH_ERRORS = AUTH_ERROR_SPECS satisfies ErrorMap;
export const COMMON_ERRORS = COMMON_ERROR_SPECS satisfies ErrorMap;

type DomainErrorMap = {
  readonly [K in DomainErrorCode]: {
    readonly message: (typeof DOMAIN_ERROR_SPECS)[K]['message'];
  };
};

type DomainErrorStatusMap = {
  readonly [K in DomainErrorCode]: (typeof DOMAIN_ERROR_SPECS)[K]['status'];
};

// Object.fromEntries 丢失静态键类型，此处按同源 DOMAIN_ERROR_SPECS 恢复精确映射。
export const DOMAIN_ERRORS = Object.fromEntries(
  Object.entries(DOMAIN_ERROR_SPECS).map(([code, { message }]) => [code, { message }]),
) as DomainErrorMap satisfies ErrorMap;

export const DOMAIN_ERROR_STATUS_MAP = Object.fromEntries(
  Object.entries(DOMAIN_ERROR_SPECS).map(([code, { status }]) => [code, status]),
) as DomainErrorStatusMap;

export const APP_ERRORS = {
  ...COMMON_ERRORS,
  ...DOMAIN_ERRORS,
} as const satisfies ErrorMap;

export type StandardErrorCode = keyof typeof COMMON_ERROR_STATUS_MAP;

export const INTERNAL_SERVER_ERROR_CODE =
  'INTERNAL_SERVER_ERROR' as const satisfies StandardErrorCode;
export const INTERNAL_SERVER_ERROR_MESSAGE = '系统内部异常' as const;

export const ERROR_STATUS_MAP = {
  ...COMMON_ERROR_STATUS_MAP,
  ...DOMAIN_ERROR_STATUS_MAP,
} as const satisfies Readonly<Record<AppErrorCode, number>>;

const isCommonErrorCode = (code: string): code is CommonErrorCode =>
  Object.hasOwn(COMMON_ERRORS, code);

const isStandardErrorCode = (code: string): code is StandardErrorCode =>
  Object.hasOwn(COMMON_ERROR_STATUS_MAP, code);

export const STANDARD_STATUS_TO_ERROR_CODE: ReadonlyMap<number, StandardErrorCode> = new Map(
  Object.entries(COMMON_ERROR_STATUS_MAP).flatMap(([code, status]) =>
    isStandardErrorCode(code) ? [[status, code] as const] : [],
  ),
);

const EXTRA_STANDARD_ERROR_MESSAGES: Partial<Readonly<Record<StandardErrorCode, string>>> = {
  METHOD_NOT_SUPPORTED: '不支持的请求方法',
};

export const resolveStandardErrorMessage = (code: StandardErrorCode): string => {
  if (isCommonErrorCode(code)) {
    return COMMON_ERRORS[code].message;
  }
  if (COMMON_ERROR_STATUS_MAP[code] >= COMMON_ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR) {
    return INTERNAL_SERVER_ERROR_MESSAGE;
  }
  return EXTRA_STANDARD_ERROR_MESSAGES[code] ?? COMMON_ERRORS.BAD_REQUEST.message;
};

export const resolveErrorStatus = (
  code: string,
  fallback: number = ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR,
): number => {
  if (Object.hasOwn(ERROR_STATUS_MAP, code)) {
    const status: unknown = Reflect.get(ERROR_STATUS_MAP, code);
    if (typeof status === 'number') {
      return status;
    }
  }
  return fallback;
};
