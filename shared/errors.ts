export interface BusinessErrorDefinition {
	code: number;
	message: string;
}

export const ErrorMap = {
	USERNAME_OR_PASSWORD_ERROR: {
		code: 10001,
		message: '账号或密码错误',
	},
	UNAUTHORIZED: {
		code: 40001,
		message: '未授权访问',
	},
	PARAMS_ERROR: {
		code: 40002,
		message: '参数异常',
	},
	USER_DISABLE: {
		code: 40003,
		message: '用户已被禁用',
	},
	COS_READ_ONLY: {
		code: 50005,
		message: 'COS 只读保护已启用，禁止上传、复制和删除',
	},
	SYSTEM_ERROR: {
		code: 50000,
		message: '系统内部异常',
	},
	TITLE_REPEAT: {
		code: 40003,
		message: '标题重复',
	},
	USERNAME_REPEAT: {
		code: 40004,
		message: '用户名重复',
	},
	DATA_NOT_EXISTS: {
		code: 40005,
		message: '数据不存在',
	},
	RESOURCE_NOT_READY: {
		code: 40006,
		message: '相关资源未准备好',
	},
	WORK_HAS_CHAPTER: {
		code: 40007,
		message: '该作品下存在章节，无法删除',
	},
	UNAUTHORIZED_OPERATION: {
		code: 40008,
		message: '无权操作',
	},
	TAG_HAS_WORK: {
		code: 40009,
		message: '该标签下存在章节，无法删除',
	},
	TAG_REPEAT: {
		code: 40010,
		message: '标签重复',
	},
	TAG_NOT_EXISTS: {
		code: 40011,
		message: '标签不存在',
	},
	CHAPTER_UPLOADING: {
		code: 40012,
		message: '章节正在上传中',
	},
	EMAIL_CODE_RATE_LIMITED: {
		code: 40013,
		message: '验证码发送过于频繁，请稍后再试',
	},
	REGISTER_CODE_INVALID: {
		code: 40014,
		message: '验证码错误或已失效，请重新获取',
	},
	REGISTER_ACCOUNT_TAKEN: {
		code: 40015,
		message: '邮箱或用户名已被占用',
	},
	REGISTER_EMAIL_TAKEN: {
		code: 40016,
		message: '该邮箱已注册，请直接登录',
	},
	LOGIN_EMAIL_NOT_REGISTERED: {
		code: 40017,
		message: '该邮箱尚未注册，请先注册账号',
	},
	READER_PASSWORD_RATE_LIMITED: {
		code: 40019,
		message: '密码登录尝试过多，请稍后重试，或使用邮箱验证码登录。',
	},
	RESET_CREDENTIAL_INVALID: {
		code: 40020,
		message: '邮箱验证已过期或已使用，请重新验证',
	},
	LOGIN_SERVICE_UNAVAILABLE: {
		code: 50001,
		message: '登录服务暂时不可用，请稍后重试',
	},
	EMAIL_SERVER_TIMEOUT: {
		code: 50002,
		message: '连接邮件服务器超时，请稍后重试',
	},
	EMAIL_SEND_FAILED: {
		code: 50003,
		message: '验证码发送失败，请稍后重试',
	},
	EMAIL_CODE_SAVE_FAILED: {
		code: 50004,
		message: '验证码保存失败，请稍后重试',
	},
	READER_ACCOUNT_UNAVAILABLE: {
		code: 40018,
		message: '该账号不可用，暂时无法登录',
	},
} as const satisfies Record<string, BusinessErrorDefinition>;

export type KeyOfErrorMap = keyof typeof ErrorMap;

export type ErrorCode = (typeof ErrorMap)[KeyOfErrorMap]['code'];
