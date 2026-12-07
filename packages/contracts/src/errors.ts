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

interface DomainErrorSpec {
  readonly status: number;
  readonly message: string;
}

const DOMAIN_ERROR_SPECS = {
  INVALID_CREDENTIALS: { status: 401, message: '账号或密码错误' },
  ADMIN_DISABLED: { status: 403, message: '管理员账号已被禁用' },
  CURRENT_PASSWORD_INVALID: { status: 400, message: '当前密码错误' },
  ADMIN_SELF_ACTION_FORBIDDEN: { status: 403, message: '不能对当前登录账号执行此操作' },
  LAST_ACTIVE_ADMIN_REQUIRED: { status: 409, message: '系统至少需要保留一名启用中的管理员' },
  USERNAME_CONFLICT: { status: 409, message: '用户名已存在' },
  WORK_TITLE_CONFLICT: { status: 409, message: '作品标题重复' },
  WORK_NO_PUBLISHED_CHAPTERS: { status: 409, message: '请先发布至少 1 话章节后再上架作品' },
  WORK_CONTENT_TYPE_LOCKED: { status: 409, message: '作品已有章节，不可切换漫画或小说类型' },
  WORK_HAS_CHAPTERS: { status: 409, message: '该作品下仍存在章节，请先清空章节后再删除' },
  MULTIPLE_ENDING_TAGS: { status: 409, message: '单部作品最多只能绑定一个结局标签' },
  CHAPTER_TITLE_CONFLICT: { status: 409, message: '章节标题重复' },
  CHAPTER_UPLOADING: { status: 409, message: '章节正在上传中' },
  CHAPTER_ORDER_STALE: { status: 409, message: '章节列表已变更，请刷新后重新排章' },
  TAG_IN_USE: { status: 409, message: '该标签下仍关联作品，无法删除' },
  TAG_CONFLICT: { status: 409, message: '标签已存在' },
  TAG_NOT_FOUND: { status: 404, message: '标签不存在' },
  TAG_KIND_LOCKED: { status: 409, message: '标签已有作品或投票引用，不可变更分类类型' },
  RESOURCE_INVALID: { status: 400, message: '资源不存在、类型不匹配或已被占用' },
  RESOURCE_NOT_READY: { status: 409, message: '相关资源未准备好' },
  UPLOAD_BATCH_EXPIRED: { status: 410, message: '上传批次已过期' },
  UPLOAD_STATE_CONFLICT: { status: 409, message: '上传批次状态冲突，请重试' },
  UPLOAD_PRODUCT_INVALID: { status: 400, message: '上传产物校验失败' },
  REQUEST_ID_CONFLICT: { status: 409, message: '同一个请求 ID 不能用于不同的提交内容' },
  CLASSIFICATION_TAG_STALE: { status: 409, message: '部分分类已更新，请重新确认后再提交' },
  STAGING_UNIT_EXPIRED: { status: 410, message: '暂存上传单元已过期' },
  RESOURCE_NOT_UPLOADED: { status: 400, message: '资源文件尚未完成上传或大小不符' },
} as const satisfies Record<string, DomainErrorSpec>;

export type DomainErrorCode = keyof typeof DOMAIN_ERROR_SPECS;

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

export type CommonErrorCode = keyof typeof COMMON_ERRORS;
export type AppErrorCode = keyof typeof APP_ERRORS;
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
