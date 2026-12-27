import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Test } from '@nestjs/testing';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { parseEnv } from '#infra/config/env.schema.ts';
import { DisabledMailService } from '#infra/mail/disabled-mail.service.ts';
import { LocalFileMailService } from '#infra/mail/local-file-mail.service.ts';
import { MailModule } from '#infra/mail/mail.module.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import { SmtpMailService } from '#infra/mail/smtp-mail.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';

vi.mock('nodemailer', () => ({
  createTransport: vi.fn<() => unknown>(),
}));

const EXACT_SMTP_FAILURE_RE = /^SMTP 邮件发送失败$/;

const BASE_ENV = {
  DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_test',
  JWT_SECRET: 'mail-unit-test-jwt-secret-at-least-32-characters',
};

const createConfigService = (overrides: Record<string, string>): AppConfigService => {
  const parsed = parseEnv({ ...BASE_ENV, ...overrides });
  return {
    value: parsed,
    nodeEnv: parsed.nodeEnv,
    isProduction: parsed.isProduction,
    mail: parsed.mail,
  } as unknown as AppConfigService;
};

const createSmtpFixture = () => {
  const sendMail =
    vi.fn<(options: { signal?: AbortSignal }) => Promise<{ accepted: Array<string> }>>();
  const close = vi.fn<Transporter['close']>();
  vi.mocked(createTransport).mockReturnValue({ sendMail, close } as unknown as Transporter);
  const service = new SmtpMailService(
    createConfigService({
      MAIL_DRIVER: 'smtp',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '465',
      SMTP_USER: 'noreply@moelian.cn',
      SMTP_PASSWORD: 'test-only',
      MAIL_FROM: 'Moelian <noreply@moelian.cn>',
    }),
  );
  return { service, sendMail, close };
};

describe('MailService drivers', () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    vi.clearAllMocks();
    vi.useRealTimers();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('LocalFileMailService 仅在非生产落盘 JSON 邮件并设置 0600 权限', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moelian-mail-test-'));
    tempDirs.push(dir);

    const service = new LocalFileMailService(
      createConfigService({ MAIL_DRIVER: 'file', MAIL_FILE_DIR: dir }),
    );
    await service.send({
      to: 'reader@example.com',
      subject: '测试验证码',
      text: '123456',
    });

    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    const filePath = join(dir, files[0] ?? '');
    const content = JSON.parse(await readFile(filePath, 'utf8')) as { to: string; text: string };
    expect(content).toEqual({
      to: 'reader@example.com',
      subject: '测试验证码',
      text: '123456',
    });
    const info = await stat(filePath);
    const expectedMode = process.platform === 'win32' ? 0o666 : 0o600;
    expect(info.mode & 0o777).toBe(expectedMode);
  });

  it('LocalFileMailService 仅在 development 模式向开发终端输出 mail.local.sent 摘要', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moelian-mail-dev-log-'));
    tempDirs.push(dir);

    const devInfo = vi.fn<(message: string, meta?: Record<string, unknown>) => void>();
    const devService = new LocalFileMailService(
      createConfigService({ NODE_ENV: 'development', MAIL_DRIVER: 'file', MAIL_FILE_DIR: dir }),
      { info: devInfo } as unknown as AppLoggerService,
    );
    await devService.send({
      to: 'reader@example.com',
      subject: 'moelian 注册验证码',
      text: 'moelian 注册验证码：482913（10 分钟内有效）。非本人操作请忽略。',
    });

    expect(devInfo).toHaveBeenCalledTimes(1);
    expect(devInfo).toHaveBeenCalledWith(
      '本地邮件已写入',
      expect.objectContaining({
        event: 'mail.local.sent',
        to: 'reader@example.com',
        subject: 'moelian 注册验证码',
        text: 'moelian 注册验证码：482913（10 分钟内有效）。非本人操作请忽略。',
        file: expect.stringContaining(dir) as unknown,
      }),
    );

    const testInfo = vi.fn<(message: string, meta?: Record<string, unknown>) => void>();
    const testService = new LocalFileMailService(
      createConfigService({ NODE_ENV: 'test', MAIL_DRIVER: 'file', MAIL_FILE_DIR: dir }),
      { info: testInfo } as unknown as AppLoggerService,
    );
    await testService.send({
      to: 'reader@example.com',
      subject: 'moelian 注册验证码',
      text: 'moelian 注册验证码：654321（10 分钟内有效）。非本人操作请忽略。',
    });
    expect(testInfo).not.toHaveBeenCalled();
  });

  it('DisabledMailService 同步拒绝预检，直接发信也返回相同错误', async () => {
    const service = new DisabledMailService();
    expect(() => service.assertAvailable()).toThrow('邮件服务尚未配置');
    await expect(
      service.send({ to: 'reader@example.com', subject: 'test', text: 'body' }),
    ).rejects.toThrow('邮件服务尚未配置');
  });

  it('SmtpMailService 开启连接池（保留空闲断连自愈）、校验 accepted 并脱敏错误码', async () => {
    const { service, sendMail } = createSmtpFixture();

    sendMail.mockResolvedValueOnce({ accepted: ['reader@example.com'] });
    await expect(
      service.send({ to: 'reader@example.com', subject: '验证码', text: '654321' }),
    ).resolves.toBeUndefined();

    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        pool: true,
        maxConnections: 3,
        maxMessages: 50,
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        requireTLS: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    );
    expect(vi.mocked(createTransport).mock.calls[0]?.[0]).not.toHaveProperty('maxRequeues', 0);
    expect(sendMail.mock.calls[0]?.[0]?.signal).toBeInstanceOf(AbortSignal);

    sendMail.mockResolvedValueOnce({ accepted: [] });
    await expect(
      service.send({ to: 'reader@example.com', subject: '验证码', text: '654321' }),
    ).rejects.toThrow('SMTP 服务未接受收件地址');

    const authErr = Object.assign(new Error('535 invalid secret-password for reader@example.com'), {
      code: 'EAUTH',
    });
    sendMail.mockRejectedValueOnce(authErr);
    await expect(
      service.send({ to: 'reader@example.com', subject: '验证码', text: '654321' }),
    ).rejects.toThrow('SMTP 邮件发送失败（EAUTH）');

    const unknownErr = Object.assign(new Error('raw leak reader@example.com'), {
      code: 'CUSTOM_ERROR',
    });
    sendMail.mockRejectedValueOnce(unknownErr);
    await expect(
      service.send({ to: 'reader@example.com', subject: '验证码', text: '654321' }),
    ).rejects.toThrow(EXACT_SMTP_FAILURE_RE);
  });

  it('SMTP 达到 10 秒总超时后通过原生 AbortSignal 中止投递并统一映射为 ETIMEDOUT', async () => {
    vi.useFakeTimers();
    const { service, sendMail } = createSmtpFixture();
    let capturedSignal: AbortSignal | undefined;
    sendMail.mockImplementationOnce(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = signal;
          signal?.addEventListener('abort', () => {
            const abortErr = Object.assign(new Error('Message sending aborted'), {
              name: 'AbortError',
              code: 'EABORT',
            });
            reject(abortErr);
          });
        }),
    );

    const outcome = service
      .send({ to: 'reader@example.com', subject: '验证码', text: '654321' })
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(capturedSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(capturedSignal?.aborted).toBe(true);
    const error = await outcome;
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: 'SMTP 邮件发送失败（ETIMEDOUT）' });
  });

  it('SMTP 连接池等模块销毁阶段的投递任务排空后再关闭，关闭后拒绝新投递', async () => {
    const { service, sendMail, close } = createSmtpFixture();
    const message = { to: 'reader@example.com', subject: '验证码', text: '654321' };
    sendMail.mockResolvedValue({ accepted: [message.to] });
    const drain = {
      async onModuleDestroy() {
        await service.send(message);
        expect(close).not.toHaveBeenCalled();
      },
    };
    const mailModule = await Test.createTestingModule({
      providers: [
        { provide: MailService, useValue: service },
        { provide: 'drain', useValue: drain },
      ],
    }).compile();
    await service.send(message);
    await mailModule.close();
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith({ force: true });
    expect(() => service.assertAvailable()).toThrow('SMTP 邮件服务已关闭');
    await expect(service.send(message)).rejects.toThrow('SMTP 邮件服务已关闭');
  });

  it('SmtpMailService 按配置透传非默认端口的 TLS 模式（本地明文测试端口与显式 SMTP_SECURE）', async () => {
    const sendMail = vi.fn<() => Promise<{ accepted: Array<string> }>>().mockResolvedValue({
      accepted: ['reader@example.com'],
    });
    vi.mocked(createTransport).mockReturnValue({
      sendMail,
      close: vi.fn<() => void>(),
    } as unknown as Transporter);

    const localRelayService = new SmtpMailService(
      createConfigService({
        MAIL_DRIVER: 'smtp',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
        SMTP_USER: 'dev',
        SMTP_PASSWORD: 'dev',
        MAIL_FROM: 'Moelian <noreply@example.com>',
      }),
    );
    await localRelayService.send({ to: 'reader@example.com', subject: '验证码', text: '123456' });
    expect(createTransport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        host: '127.0.0.1',
        port: 1025,
        secure: false,
        requireTLS: false,
      }),
    );

    const customTlsService = new SmtpMailService(
      createConfigService({
        MAIL_DRIVER: 'smtp',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '2465',
        SMTP_SECURE: 'true',
        SMTP_USER: 'noreply@example.com',
        SMTP_PASSWORD: 'secret-password',
        MAIL_FROM: 'Moelian <noreply@example.com>',
      }),
    );
    await customTlsService.send({ to: 'reader@example.com', subject: '验证码', text: '123456' });
    expect(createTransport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        host: 'smtp.example.com',
        port: 2465,
        secure: true,
        requireTLS: false,
      }),
    );
  });

  it('MailModule 按 MAIL_DRIVER 工厂装配对应驱动实现', async () => {
    const fileModule = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: { ...BASE_ENV, MAIL_DRIVER: 'file' },
        }),
        MailModule,
      ],
    }).compile();
    expect(fileModule.get(MailService)).toBeInstanceOf(LocalFileMailService);
    await fileModule.close();

    const disabledModule = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: { ...BASE_ENV, MAIL_DRIVER: 'disabled' },
        }),
        MailModule,
      ],
    }).compile();
    expect(disabledModule.get(MailService)).toBeInstanceOf(DisabledMailService);
    await disabledModule.close();
  });
});
