import { createHmac } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';

import { sendRegisterCode, sendLoginCode, sendResetCode, type EmailConfig } from '~/server/service/email-verification';
import { BusinessException } from '~/server/types/business_exception';
import { ErrorMap } from '~/shared/errors';

const mocks = vi.hoisted(() => ({
  findReaderByEmail: vi.fn(), findReaderLoginStatusByEmail: vi.fn(), saveEmailVerificationCode: vi.fn(),
  reserveEmailVerificationCode: vi.fn(), releaseEmailVerificationCode: vi.fn(),
  reserveEmailCode: vi.fn(), commitEmailCode: vi.fn(), releaseEmailCode: vi.fn(), verify: vi.fn(), sendMail: vi.fn(), warn: vi.fn(),
}));
vi.mock('~/server/lib/winston', () => ({ default: { warn: mocks.warn } }));
vi.mock('~/server/repository/reader', () => ({ findReaderByEmail: mocks.findReaderByEmail, findReaderLoginStatusByEmail: mocks.findReaderLoginStatusByEmail }));
vi.mock('~/server/repository/email-verification', () => ({
  saveEmailVerificationCode: mocks.saveEmailVerificationCode,
  reserveEmailVerificationCode: mocks.reserveEmailVerificationCode,
  releaseEmailVerificationCode: mocks.releaseEmailVerificationCode,
}));
vi.mock('~/server/service/email-code-rate-limit', () => ({
  emailCodeReservationTtlSeconds: 60,
  reserveEmailCode: mocks.reserveEmailCode,
  commitEmailCode: mocks.commitEmailCode,
  releaseEmailCode: mocks.releaseEmailCode,
}));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ verify: mocks.verify, sendMail: mocks.sendMail }) } }));

const config: EmailConfig = {
  smtp: { host: 'smtp.example.com', port: 465, secure: true, user: 'sender@example.com', password: 'test-only', from: 'sender@example.com' },
  emailCodeSecret: 'a'.repeat(32),
  rateLimit: { redisUrl: 'redis://test', cooldownSeconds: 60, codeTtlSeconds: 600 },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findReaderByEmail.mockResolvedValue(null);
  mocks.findReaderLoginStatusByEmail.mockResolvedValue({ id: 1, status: 'Enable', deleted_at: null });
  mocks.reserveEmailCode.mockResolvedValue('reserved');
  mocks.reserveEmailVerificationCode.mockResolvedValue(true);
  mocks.releaseEmailVerificationCode.mockResolvedValue(undefined);
  mocks.saveEmailVerificationCode.mockResolvedValue(true);
  mocks.commitEmailCode.mockResolvedValue(undefined);
  mocks.releaseEmailCode.mockResolvedValue(undefined);
  mocks.verify.mockResolvedValue(true);
  mocks.sendMail.mockResolvedValue({});
});

test('成功发送时写入验证码哈希，不存明文', async () => {
  await sendRegisterCode('User@Example.com', config);
  expect(mocks.verify).toHaveBeenCalledOnce();
  const mail = mocks.sendMail.mock.calls[0][0];
  const code = mail.text.match(/\d{6}/)?.[0];
  expect(code).toMatch(/^\d{6}$/);
  expect(mail.from).toEqual({ name: 'moelian', address: config.smtp.from });
  expect(mail.html).toContain('https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/Public/moelian-logo.png');
  expect(mail.html).toContain('https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/Public/novel-share-yuri-hands.png');
  expect(mail.html).toContain('bgcolor="#fffaf1"');
  expect(mail.html).not.toMatch(/cid:|data:|q-sign-|background:#ffffff|border-radius/);
  expect(mail).not.toHaveProperty('attachments');
  expect(mail.html).toContain('注册验证码</h1>');
  expect(mail.html).toContain(`>${code}</p>`);
  expect(mail.html).toContain('请在 10 分钟内使用此验证码。');
  expect(mail.html).not.toContain(config.smtp.from);
  expect(mocks.saveEmailVerificationCode).toHaveBeenCalledWith('User@Example.com', expect.any(String), expect.stringMatching(/^[a-f\d]{64}$/), 'register', 600);
  expect(mocks.saveEmailVerificationCode.mock.calls[0][2]).toBe(
    createHmac('sha256', config.emailCodeSecret).update(`register:User@Example.com:${code}`).digest('hex'),
  );
  const order = [mocks.findReaderByEmail, mocks.reserveEmailVerificationCode, mocks.reserveEmailCode, mocks.verify, mocks.sendMail,
    mocks.saveEmailVerificationCode, mocks.commitEmailCode].map(fn => fn.mock.invocationCallOrder[0]);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(mocks.commitEmailCode).toHaveBeenCalledWith('register', 'User@Example.com', expect.any(String), config.rateLimit);
  const token = mocks.reserveEmailVerificationCode.mock.calls[0][1];
  expect(mocks.saveEmailVerificationCode.mock.calls[0][1]).toBe(token);
  expect(mocks.reserveEmailCode.mock.calls[0][2]).toBe(token);
});

test('邮件有效期文案使用配置，不写死十分钟', async () => {
  await sendRegisterCode('User@Example.com', {
    ...config, rateLimit: { ...config.rateLimit, codeTtlSeconds: 90 },
  });
  const mail = mocks.sendMail.mock.calls[0][0];
  expect(mail.text).toContain('90 秒');
  expect(mail.html).toContain('90 秒');
});

test('找回邮件使用独立 reset 用途和重置密码文案', async () => {
  await sendResetCode('User@Example.com', config);
  const mail = mocks.sendMail.mock.calls[0][0];
  const code = mail.text.match(/\d{6}/)?.[0];
  expect(mail.subject).toBe('moelian 重置密码验证码');
  expect(mocks.saveEmailVerificationCode).toHaveBeenCalledWith('User@Example.com', expect.any(String),
    createHmac('sha256', config.emailCodeSecret).update(`reset:User@Example.com:${code}`).digest('hex'), 'reset', 600);
  expect(mocks.commitEmailCode).toHaveBeenCalledWith('reset', 'User@Example.com', expect.any(String), config.rateLimit);
});
test('未注册或停用的读者不能获取找回验证码', async () => {
  mocks.findReaderLoginStatusByEmail.mockResolvedValue(null);
  await expect(sendResetCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.LOGIN_EMAIL_NOT_REGISTERED);
  mocks.findReaderLoginStatusByEmail.mockResolvedValue({ id: 1, status: 'Disable', deleted_at: null });
  await expect(sendResetCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.READER_ACCOUNT_UNAVAILABLE);
  expect(mocks.sendMail).not.toHaveBeenCalled();
});

test('已注册邮箱抛出专用业务错误，不预留 Redis、不调用 SMTP', async () => {
  mocks.findReaderByEmail.mockResolvedValue({ id: 1 });
  const result = sendRegisterCode('User@Example.com', config);
  await expect(result).rejects.toBeInstanceOf(BusinessException);
  await expect(result).rejects.toMatchObject(ErrorMap.REGISTER_EMAIL_TAKEN);
  expect(mocks.findReaderByEmail).toHaveBeenCalledWith('User@Example.com');
  expect(mocks.reserveEmailCode).not.toHaveBeenCalled();
  expect(mocks.commitEmailCode).not.toHaveBeenCalled();
  expect(mocks.releaseEmailCode).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.sendMail).not.toHaveBeenCalled();
  expect(mocks.saveEmailVerificationCode).not.toHaveBeenCalled();
  expect(mocks.warn).not.toHaveBeenCalled();
});

test('Redis 限制重复发送', async () => {
  mocks.reserveEmailCode.mockResolvedValue('cooldown');
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送过于频繁');
  expect(mocks.sendMail).not.toHaveBeenCalled();
  expect(mocks.releaseEmailVerificationCode).toHaveBeenCalledWith('User@Example.com', expect.any(String), 'register');
});

test('数据库已有发送预留时不进入 Redis 或 SMTP', async () => {
  mocks.reserveEmailVerificationCode.mockResolvedValue(false);
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.EMAIL_CODE_RATE_LIMITED);
  expect(mocks.reserveEmailCode).not.toHaveBeenCalled();
  expect(mocks.sendMail).not.toHaveBeenCalled();
});

test('数据库预留失败返回服务不可用，不继续发送', async () => {
  mocks.reserveEmailVerificationCode.mockRejectedValue(new Error('DB SECRET'));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  expect(mocks.sendMail).not.toHaveBeenCalled();
});

test('数据库清理失败也会尝试释放 Redis 预留', async () => {
  mocks.verify.mockRejectedValue(new Error('SMTP failed'));
  mocks.releaseEmailVerificationCode.mockRejectedValue(new Error('DB failed'));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  expect(mocks.releaseEmailCode).toHaveBeenCalledOnce();
});

test('旧 SMTP 请求恢复后无法覆盖新请求已经发布的验证码', async () => {
  let pending: string | null = null;
  let savedHash: string | null = null;
  let resumeOld!: () => void;
  let notifyStarted!: () => void;
  const started = new Promise<void>(resolve => { notifyStarted = resolve; });
  mocks.reserveEmailVerificationCode.mockImplementation(async (_email, token) => { pending = token; return true; });
  mocks.saveEmailVerificationCode.mockImplementation(async (_email, token, hash) => {
    if (token !== pending) return false;
    savedHash = hash;
    pending = null;
    return true;
  });
  mocks.releaseEmailVerificationCode.mockImplementation(async (_email, token) => { if (pending === token) pending = null; });
  mocks.sendMail.mockImplementationOnce(() => {
    notifyStarted();
    return new Promise<void>(resolve => { resumeOld = resolve; });
  }).mockResolvedValue(undefined);
  const old = sendRegisterCode('User@Example.com', config);
  const rejected = expect(old).rejects.toMatchObject(ErrorMap.EMAIL_CODE_SAVE_FAILED);
  await started;
  pending = null; // 模拟旧预留到期。
  await sendRegisterCode('User@Example.com', config);
  const newHash = savedHash;
  resumeOld();
  await rejected;
  expect(savedHash).toBe(newHash);
  expect(mocks.commitEmailCode).toHaveBeenCalledOnce();
});

test('SMTP 验证失败时释放 Redis 预留，不发送邮件', async () => {
  mocks.verify.mockRejectedValue(Object.assign(new Error('SMTP credential secret'), { code: 'EAUTH' }));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送失败');
  expect(mocks.releaseEmailCode).toHaveBeenCalledWith('register', 'User@Example.com', expect.any(String), config.rateLimit);
  expect(mocks.warn).toHaveBeenCalledWith('邮箱验证码发送流程失败', { purpose: 'register', stage: 'verify', code: 'EAUTH' });
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('credential secret');
});

test('SMTP 发送失败时释放 Redis 预留', async () => {
  mocks.sendMail.mockRejectedValue(Object.assign(new Error('private SMTP message'), { code: 'ETIMEDOUT' }));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.EMAIL_SERVER_TIMEOUT);
  expect(mocks.releaseEmailCode).toHaveBeenCalledOnce();
  expect(mocks.warn).toHaveBeenCalledWith('邮箱验证码发送流程失败', { purpose: 'register', stage: 'send', code: 'ETIMEDOUT' });
});

test('未知 SMTP 错误码不原样记录', async () => {
  mocks.sendMail.mockRejectedValue(Object.assign(new Error('private'), { code: 'SECRET_VALUE' }));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送失败');
  expect(mocks.warn).toHaveBeenCalledWith('邮箱验证码发送流程失败', { purpose: 'register', stage: 'send', code: 'UNKNOWN' });
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('SECRET_VALUE');
});

test('SMTP 未配置时拒绝发送', async () => {
  await expect(sendRegisterCode('User@Example.com', { ...config, emailCodeSecret: '' })).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  expect(mocks.reserveEmailCode).not.toHaveBeenCalled();
});

test('登录码只发往已启用的账号', async () => {
  await sendLoginCode('User@Example.com', config);
  expect(mocks.findReaderLoginStatusByEmail).toHaveBeenCalledWith('User@Example.com');
  expect(mocks.reserveEmailCode).toHaveBeenCalledWith('login', 'User@Example.com', expect.any(String), config.rateLimit);
  const mail = mocks.sendMail.mock.calls[0][0];
  expect(mail.subject).toBe('moelian 登录验证码');
  expect(mail.html).toContain('登录验证码</h1>');
});

test.each([
  ['未注册', null, ErrorMap.LOGIN_EMAIL_NOT_REGISTERED],
  ['停用', { id: 1, status: 'Disable', deleted_at: null }, ErrorMap.READER_ACCOUNT_UNAVAILABLE],
  ['软删除', { id: 1, status: 'Enable', deleted_at: new Date() }, ErrorMap.READER_ACCOUNT_UNAVAILABLE],
])('%s 的账号明确报错且不发送登录码', async (_name, reader, error) => {
  mocks.findReaderLoginStatusByEmail.mockResolvedValue(reader);
  await expect(sendLoginCode('User@Example.com', config)).rejects.toMatchObject(error);
  expect(mocks.reserveEmailCode).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.sendMail).not.toHaveBeenCalled();
  expect(mocks.saveEmailVerificationCode).not.toHaveBeenCalled();
  expect(mocks.commitEmailCode).not.toHaveBeenCalled();
});

test('Redis 允许覆盖仍在有效期内的旧验证码', async () => {
  mocks.reserveEmailCode.mockResolvedValue('reserved');
  await sendRegisterCode('User@Example.com', config);
  expect(mocks.sendMail).toHaveBeenCalledOnce();
  expect(mocks.commitEmailCode).toHaveBeenCalledOnce();
});

test.each(['verify', 'sendMail'] as const)('%s 超时返回业务错误，不泄露凭据', async (method) => {
  mocks[method].mockRejectedValue(Object.assign(new Error('SECRET'), { code: 'ETIMEDOUT' }));
  await expect(sendLoginCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.EMAIL_SERVER_TIMEOUT);
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('SECRET');
});

test.each(['reserveEmailCode', 'commitEmailCode', 'releaseEmailCode'] as const)('%s Redis 故障返回服务不可用', async (method) => {
  mocks[method].mockRejectedValue(new Error('redis://SECRET'));
  if (method === 'releaseEmailCode') mocks.verify.mockRejectedValue(new Error('SMTP SECRET'));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('SECRET');
});

test('数据库查询故障不归类 SMTP、不发送邮件', async () => {
  mocks.findReaderByEmail.mockRejectedValue(new Error('DB SECRET'));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  expect(mocks.verify).not.toHaveBeenCalled();
});

test('数据库保存异常即使带 ETIMEDOUT 也不是 SMTP 超时', async () => {
  mocks.saveEmailVerificationCode.mockRejectedValue(Object.assign(new Error('DB SECRET'), { code: 'ETIMEDOUT' }));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.EMAIL_CODE_SAVE_FAILED);
});

test('验证码写入失败时释放 Redis 预留', async () => {
  mocks.saveEmailVerificationCode.mockResolvedValue(false);
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toMatchObject(ErrorMap.EMAIL_CODE_SAVE_FAILED);
  expect(mocks.releaseEmailCode).toHaveBeenCalledOnce();
  expect(mocks.warn).toHaveBeenCalledWith('邮箱验证码发送流程失败', { purpose: 'register', stage: 'save', code: 'SAVE_FAILED' });
  expect(mocks.warn.mock.invocationCallOrder[0]).toBeLessThan(mocks.releaseEmailCode.mock.invocationCallOrder[0]);
  expect(mocks.commitEmailCode).not.toHaveBeenCalled();
});
