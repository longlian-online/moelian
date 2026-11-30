import type { ErrorMap } from '@orpc/contract';
import { COMMON_ERROR_STATUS_MAP } from '@orpc/openapi';

export const PUBLIC_ERRORS = {
  BAD_REQUEST: {
    message: '请求参数异常',
  },
  NOT_FOUND: {
    message: '资源不存在',
  },
  PAYLOAD_TOO_LARGE: {
    message: '请求内容过大',
  },
  UNSUPPORTED_MEDIA_TYPE: {
    message: '不支持的媒体类型',
  },
  TOO_MANY_REQUESTS: {
    message: '请求过于频繁，请稍后再试',
  },
  INTERNAL_SERVER_ERROR: {
    message: '系统内部异常',
  },
} as const satisfies ErrorMap;

export const AUTH_ERRORS = {
  UNAUTHORIZED: {
    message: '未授权访问',
  },
  FORBIDDEN: {
    message: '无权执行此操作',
  },
} as const satisfies ErrorMap;

export const COMMON_ERRORS = {
  ...PUBLIC_ERRORS,
  ...AUTH_ERRORS,
} as const satisfies ErrorMap;

export const DOMAIN_ERRORS = {
  INVALID_CREDENTIALS: {
    message: '账号或密码错误',
  },
  USER_DISABLED: {
    message: '用户已被禁用',
  },
  USERNAME_CONFLICT: {
    message: '用户名已存在',
  },
  WORK_TITLE_CONFLICT: {
    message: '作品标题重复',
  },
  WORK_HAS_CHAPTERS: {
    message: '该作品下存在章节，无法删除',
  },
  CHAPTER_TITLE_CONFLICT: {
    message: '章节标题重复',
  },
  CHAPTER_UPLOADING: {
    message: '章节正在上传中',
  },
  TAG_IN_USE: {
    message: '该标签下仍关联作品，无法删除',
  },
  TAG_CONFLICT: {
    message: '标签已存在',
  },
  TAG_NOT_FOUND: {
    message: '标签不存在',
  },
  RESOURCE_NOT_READY: {
    message: '相关资源未准备好',
  },
  UPLOAD_BATCH_EXPIRED: {
    message: '上传批次已过期',
  },
  UPLOAD_STATE_CONFLICT: {
    message: '上传批次状态冲突，请重试',
  },
  UPLOAD_PRODUCT_INVALID: {
    message: '上传产物校验失败',
  },
  REQUEST_ID_CONFLICT: {
    message: '同一个请求 ID 不能用于不同的提交内容',
  },
  CLASSIFICATION_TAG_STALE: {
    message: '部分分类已更新，请重新确认后再提交',
  },
} as const satisfies ErrorMap;

export type CommonErrorCode = keyof typeof COMMON_ERRORS;
export type DomainErrorCode = keyof typeof DOMAIN_ERRORS;
export type AppErrorCode = CommonErrorCode | DomainErrorCode;

export const DOMAIN_ERROR_STATUS_MAP = {
  INVALID_CREDENTIALS: 401,
  USER_DISABLED: 403,
  USERNAME_CONFLICT: 409,
  WORK_TITLE_CONFLICT: 409,
  WORK_HAS_CHAPTERS: 409,
  CHAPTER_TITLE_CONFLICT: 409,
  CHAPTER_UPLOADING: 409,
  TAG_IN_USE: 409,
  TAG_CONFLICT: 409,
  TAG_NOT_FOUND: 404,
  RESOURCE_NOT_READY: 409,
  UPLOAD_BATCH_EXPIRED: 410,
  UPLOAD_STATE_CONFLICT: 409,
  UPLOAD_PRODUCT_INVALID: 400,
  REQUEST_ID_CONFLICT: 409,
  CLASSIFICATION_TAG_STALE: 409,
} as const satisfies Record<DomainErrorCode, number>;

export const ERROR_STATUS_MAP: Readonly<Record<string, number>> = {
  ...COMMON_ERROR_STATUS_MAP,
  ...DOMAIN_ERROR_STATUS_MAP,
};
