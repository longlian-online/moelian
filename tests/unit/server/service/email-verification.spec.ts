import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUserByEmail: vi.fn(), reserveRegisterCode: vi.fn(), completeRegisterCode: vi.fn(),
  releaseRegisterCode: vi.fn(), verify: vi.fn(), sendMail: vi.fn(), warn: vi.fn(),
}));
vi.mock('~/server/lib/winston', () => ({ default: { warn: mocks.warn } }));
vi.mock('~/server/repository/user', () => ({ findUserByEmail: mocks.findUserByEmail }));
vi.mock('~/server/repository/email-verification', () => ({
  reserveRegisterCode: mocks.reserveRegisterCode,
  completeRegisterCode: mocks.completeRegisterCode,
  releaseRegisterCode: mocks.releaseRegisterCode,
}));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ verify: mocks.verify, sendMail: mocks.sendMail }) } }));

import { sendRegisterCode, type EmailConfig } from '~/server/service/email-verification';

const config: EmailConfig = {
  smtp: { host: 'smtp.example.com', port: 465, secure: true, user: 'sender@example.com', password: 'test-only', from: 'sender@example.com' },
  emailCodeSecret: 'a'.repeat(32),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findUserByEmail.mockResolvedValue(null);
  mocks.reserveRegisterCode.mockResolvedValue(true);
  mocks.completeRegisterCode.mockResolvedValue(true);
  mocks.releaseRegisterCode.mockResolvedValue(undefined);
  mocks.verify.mockResolvedValue(true);
  mocks.sendMail.mockResolvedValue({});
});

test('成功发送时写入验证码哈希，不存明文', async () => {
  await sendRegisterCode('User@Example.com', config);
  expect(mocks.verify).toHaveBeenCalledOnce();
  expect(mocks.sendMail).toHaveBeenCalledOnce();
  const mail = mocks.sendMail.mock.calls[0][0];
  expect(mail.to).toBe('User@Example.com');
  const code = mail.text.match(/\d{6}/)?.[0];
  expect(code).toMatch(/^\d{6}$/);
  expect(mocks.completeRegisterCode).toHaveBeenCalledWith('User@Example.com', expect.any(String), expect.stringMatching(/^[a-f\d]{64}$/), expect.any(Date));
  expect(mocks.completeRegisterCode.mock.calls[0][2]).not.toContain(code);
  expect(mocks.releaseRegisterCode).not.toHaveBeenCalled();
});

test('已注册邮箱不发送，不创建占位', async () => {
  mocks.findUserByEmail.mockResolvedValue({ id: 1 });
  await sendRegisterCode('User@Example.com', config);
  expect(mocks.reserveRegisterCode).not.toHaveBeenCalled();
  expect(mocks.sendMail).not.toHaveBeenCalled();
});

test('重发间隔和日限额由数据库拒绝占位', async () => {
  mocks.reserveRegisterCode.mockResolvedValue(false);
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送过于频繁');
  expect(mocks.sendMail).not.toHaveBeenCalled();
});

test('SMTP 验证失败时不发送邮件，只记录白名单错误码', async () => {
  const error = Object.assign(new Error('SMTP credential secret and recipient'), { code: 'EAUTH' });
  mocks.verify.mockRejectedValue(error);
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送失败');
  expect(mocks.sendMail).not.toHaveBeenCalled();
  expect(mocks.releaseRegisterCode).toHaveBeenCalledWith('User@Example.com', expect.any(String));
  expect(mocks.completeRegisterCode).not.toHaveBeenCalled();
  expect(mocks.warn).toHaveBeenCalledWith('注册验证码发送流程失败', { stage: 'verify', code: 'EAUTH' });
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('credential secret');
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('User@Example.com');
});

test('SMTP 验证通过但发送失败时记录 send 阶段并释放占位', async () => {
  mocks.sendMail.mockRejectedValue(Object.assign(new Error('private SMTP message'), { code: 'ETIMEDOUT' }));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送失败');
  expect(mocks.verify).toHaveBeenCalledOnce();
  expect(mocks.sendMail).toHaveBeenCalledOnce();
  expect(mocks.releaseRegisterCode).toHaveBeenCalledWith('User@Example.com', expect.any(String));
  expect(mocks.completeRegisterCode).not.toHaveBeenCalled();
  expect(mocks.warn).toHaveBeenCalledWith('注册验证码发送流程失败', { stage: 'send', code: 'ETIMEDOUT' });
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('private SMTP message');
});

test('未知 SMTP 错误码不原样记录', async () => {
  mocks.sendMail.mockRejectedValue(Object.assign(new Error('private'), { code: 'SECRET_VALUE' }));
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送失败');
  expect(mocks.warn).toHaveBeenCalledWith('注册验证码发送流程失败', { stage: 'send', code: 'UNKNOWN' });
  expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('SECRET_VALUE');
});

test('SMTP 未配置时拒绝发送', async () => {
  await expect(sendRegisterCode('User@Example.com', { ...config, emailCodeSecret: '' })).rejects.toThrow('尚未配置');
  expect(mocks.reserveRegisterCode).not.toHaveBeenCalled();
});

test('发送成功但占位过期或已被替换时不能声称成功', async () => {
  mocks.completeRegisterCode.mockResolvedValue(false);
  await expect(sendRegisterCode('User@Example.com', config)).rejects.toThrow('验证码发送失败');
  expect(mocks.releaseRegisterCode).toHaveBeenCalledOnce();
  expect(mocks.warn).toHaveBeenCalledWith('注册验证码发送流程失败', { stage: 'save', code: 'SAVE_FAILED' });
});
