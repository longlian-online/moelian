export interface DomainErrorSpec {
  readonly status: number;
  readonly message: string;
}

export const PUBLIC_ERROR_SPECS = {
  BAD_REQUEST: { message: '请求参数异常' },
  NOT_FOUND: { message: '资源不存在' },
  PAYLOAD_TOO_LARGE: { message: '请求内容过大' },
  UNSUPPORTED_MEDIA_TYPE: { message: '不支持的媒体类型' },
  TOO_MANY_REQUESTS: { message: '请求过于频繁，请稍后再试' },
} as const;

export const AUTH_ERROR_SPECS = {
  UNAUTHORIZED: { message: '未授权访问' },
  FORBIDDEN: { message: '无权执行此操作' },
} as const;

export const COMMON_ERROR_SPECS = {
  ...PUBLIC_ERROR_SPECS,
  ...AUTH_ERROR_SPECS,
} as const;

export const DOMAIN_ERROR_SPECS = {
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
  CHAPTER_ORDER_STALE: { status: 409, message: '章节列表已变更，请刷新后重新排章' },
  TAG_IN_USE: { status: 409, message: '该标签下仍关联作品，无法删除' },
  TAG_CONFLICT: { status: 409, message: '标签已存在' },
  TAG_NOT_FOUND: { status: 404, message: '标签不存在' },
  TAG_KIND_LOCKED: { status: 409, message: '标签已有作品或投票引用，不可变更分类类型' },
  RESOURCE_INVALID: { status: 400, message: '资源不存在、类型不匹配或已被占用' },
  RESOURCE_NOT_READY: { status: 409, message: '相关资源未准备好' },
  UPLOAD_STATE_CONFLICT: { status: 409, message: '上传状态冲突，请刷新后重试' },
  UPLOAD_PRODUCT_INVALID: { status: 400, message: '上传产物校验失败' },
  REQUEST_ID_CONFLICT: { status: 409, message: '同一个请求 ID 不能用于不同的提交内容' },
  CLASSIFICATION_TAG_STALE: { status: 409, message: '部分分类已更新，请重新确认后再提交' },
  RESOURCE_NOT_UPLOADED: { status: 400, message: '资源文件尚未完成上传或大小不符' },
  CONFIG_VERSION_CONFLICT: { status: 409, message: '配置正在并发更新，请稍后重试' },
  USER_CODE_INVALID: { status: 400, message: '验证码无效或已过期' },
  USER_ACCOUNT_CONFLICT: { status: 409, message: '邮箱已注册' },
  USER_MAIL_DAILY_LIMIT: { status: 429, message: '今日邮件已达到限额，请明天再试吧～' },
} as const satisfies Record<string, DomainErrorSpec>;

export type CommonErrorCode = keyof typeof COMMON_ERROR_SPECS;
export type DomainErrorCode = keyof typeof DOMAIN_ERROR_SPECS;
export type AppErrorCode = CommonErrorCode | DomainErrorCode;

const APP_ERROR_SPEC_ENTRIES: ReadonlyArray<readonly [AppErrorCode, { readonly message: string }]> =
  [
    ...(Object.entries(COMMON_ERROR_SPECS) as Array<[CommonErrorCode, { message: string }]>),
    ...(Object.entries(DOMAIN_ERROR_SPECS) as Array<[DomainErrorCode, DomainErrorSpec]>),
  ];

// Object.fromEntries 丢失静态键类型，按同源 COMMON/DOMAIN_ERROR_SPECS 恢复精确只读映射。
export const APP_ERROR_MESSAGES = Object.fromEntries(
  APP_ERROR_SPEC_ENTRIES.map(([code, { message }]) => [code, message]),
) as Readonly<Record<AppErrorCode, string>>;
