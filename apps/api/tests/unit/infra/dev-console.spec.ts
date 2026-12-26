import { createConsola, LogLevels } from 'consola';
import type { LogObject } from 'consola';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';

import {
  emitDevLog,
  formatDisplayBaseUrl,
  logStartupError,
  resolveConsoleFormat,
  shouldSuppressDevHttpLog,
  shouldSuppressNestStartupLog,
} from '#infra/observability/dev-console.ts';

const createRecordingConsole = () => {
  const records: Array<LogObject> = [];
  const instance = createConsola({
    level: LogLevels.trace,
    reporters: [
      {
        log: (logObj) => {
          records.push(logObj);
        },
      },
    ],
  });
  return { instance, records };
};

describe('dev console (consola bridge)', () => {
  it('按运行环境与 TTY 状态正确分流控制台日志格式', () => {
    expect(resolveConsoleFormat('auto', 'development', true)).toBe('pretty');
    expect(resolveConsoleFormat('auto', 'development', false)).toBe('json');
    expect(resolveConsoleFormat('auto', 'production', true)).toBe('json');
    expect(resolveConsoleFormat('auto', 'test', true)).toBe('json');
    expect(resolveConsoleFormat('json', 'development', true)).toBe('json');
    expect(resolveConsoleFormat('pretty', 'production', false)).toBe('pretty');
  });

  it('开发态 info 级别默认折叠 NestJS 启动噪音与 LocksModule，warn/error 与 debug 正常透出', () => {
    expect(shouldSuppressNestStartupLog('info', 'RouterExplorer', 'info')).toBe(true);
    expect(shouldSuppressNestStartupLog('info', 'InstanceLoader', 'info')).toBe(true);
    expect(shouldSuppressNestStartupLog('info', 'LocksModule', 'info')).toBe(true);
    expect(shouldSuppressNestStartupLog('warn', 'RouterExplorer', 'info')).toBe(false);
    expect(shouldSuppressNestStartupLog('error', 'InstanceLoader', 'info')).toBe(false);
    expect(shouldSuppressNestStartupLog('info', 'RouterExplorer', 'debug')).toBe(false);
    expect(shouldSuppressNestStartupLog('info', 'LocksModule', 'debug')).toBe(false);
    expect(shouldSuppressNestStartupLog('info', 'ChapterUploadService', 'info')).toBe(false);
  });

  it('开发态默认静默 2xx 本地存储静态资源、CORS 预检与健康探针，4xx/5xx 与 debug 正常保留', () => {
    expect(
      shouldSuppressDevHttpLog(
        { method: 'GET', route: '/__dev/storage/*key', status_code: 200 },
        'info',
      ),
    ).toBe(true);
    expect(
      shouldSuppressDevHttpLog({ method: 'OPTIONS', route: 'unmatched', status_code: 204 }, 'info'),
    ).toBe(true);
    expect(
      shouldSuppressDevHttpLog({ method: 'GET', route: '/healthz', status_code: 200 }, 'info'),
    ).toBe(true);
    expect(
      shouldSuppressDevHttpLog({ method: 'GET', route: '/readyz', status_code: 200 }, 'info'),
    ).toBe(true);
    expect(
      shouldSuppressDevHttpLog(
        { method: 'GET', route: '/__dev/storage/*key', status_code: 404 },
        'info',
      ),
    ).toBe(false);
    expect(
      shouldSuppressDevHttpLog(
        { method: 'GET', route: '/__dev/storage/*key', status_code: 200 },
        'debug',
      ),
    ).toBe(false);
    expect(
      shouldSuppressDevHttpLog({ method: 'GET', route: '/public/works', status_code: 200 }, 'info'),
    ).toBe(false);
  });

  it('归一化通配监听地址与 IPv6 为可点击 URL', () => {
    expect(formatDisplayBaseUrl('127.0.0.1', 3001)).toEqual({ url: 'http://127.0.0.1:3001' });
    expect(formatDisplayBaseUrl('0.0.0.0', 3001)).toEqual({
      url: 'http://localhost:3001',
      bindHint: '0.0.0.0:3001',
    });
    expect(formatDisplayBaseUrl('::1', 3001)).toEqual({ url: 'http://[::1]:3001' });
  });

  it('将 api.started 委托给 consola.box 渲染启动卡片', () => {
    const { instance, records } = createRecordingConsole();

    emitDevLog(
      instance,
      {
        event: 'api.started',
        url: 'http://127.0.0.1:3001',
        docs_url: 'http://127.0.0.1:3001/docs',
        openapi_url: 'http://127.0.0.1:3001/openapi.json',
        health_url: 'http://127.0.0.1:3001/healthz',
        docs_enabled: true,
        node_env: 'development',
        cron_enabled: false,
        otel_signals: [],
        startup_ms: 42,
      },
      'info',
    );

    expect(records).toHaveLength(1);
    expect(records[0]?.type).toBe('box');
    expect(records[0]?.title).toBe('Moelian API  ready in 42 ms');
    expect(records[0]?.args[0]).toContain('http://127.0.0.1:3001/docs');
    expect(records[0]?.args[0]).toContain('http://127.0.0.1:3001/openapi.json');
    expect(records[0]?.args[0]).toContain('http://127.0.0.1:3001/healthz');

    emitDevLog(
      instance,
      {
        event: 'api.started',
        url: 'http://localhost:3001',
        public_url: 'https://api.moelian.orb.local',
        bind_hint: '0.0.0.0:3001',
        docs_url: 'https://api.moelian.orb.local/docs',
        health_url: 'https://api.moelian.orb.local/healthz',
        storage_driver: 'local',
        docs_enabled: true,
        node_env: 'development',
        cron_enabled: false,
        otel_signals: [],
        startup_ms: 35,
      },
      'info',
    );
    expect(records).toHaveLength(2);
    expect(records[1]?.args[0]).toContain('Public:   https://api.moelian.orb.local');
    expect(records[1]?.args[0]).toContain('Storage:  local');

    emitDevLog(
      instance,
      {
        event: 'api.started',
        url: 'http://localhost:3001',
        public_url: 'https://api.moelian.orb.local',
        storage_driver: 'local',
        docs_enabled: true,
        node_env: 'development',
        startup_ms: 38,
      },
      'info',
      { suppressStartupBox: true },
    );
    expect(records).toHaveLength(3);
    expect(records[2]?.type).toBe('info');
    expect(records[2]?.args[0]).toBe(
      'Moelian API ready in 38ms · https://api.moelian.orb.local storage=local',
    );
  });

  it('按 HTTP 状态码路由请求日志级别，并透传上下文与脱敏错误给 consola', () => {
    const { instance, records } = createRecordingConsole();

    emitDevLog(
      instance,
      { context: 'RouterExplorer', level: 'info', message: 'Mapped route' },
      'info',
    );
    expect(records).toHaveLength(0);

    emitDevLog(
      instance,
      {
        event: 'http.request.completed',
        method: 'GET',
        route: '/public/works',
        status_code: 200,
        duration_ms: 12.4,
        request_id: 'a1b2c3d4-0000-0000-0000-000000000000',
      },
      'info',
    );
    emitDevLog(
      instance,
      {
        event: 'http.request.completed',
        method: 'POST',
        route: '/admin/works',
        status_code: 409,
        duration_ms: 8.1,
        error_code: 'WORK_TITLE_CONFLICT',
        request_id: 'e5f6g7h8-0000-0000-0000-000000000000',
      },
      'info',
    );
    emitDevLog(
      instance,
      {
        level: 'error',
        context: 'ErrorHandlerService',
        message: '未捕获系统异常',
        request_id: '9f8e7d6c-0000-0000-0000-000000000000',
        error: {
          name: 'Error',
          message: 'db down',
          stack: 'Error: db down\n    at query (works.service.ts:42:11)',
        },
      },
      'info',
    );

    expect(records).toHaveLength(3);
    expect(records[0]?.type).toBe('info');
    expect(records[0]?.args[0]).toBe('GET /public/works 200 12.4ms req=a1b2c3d4');
    expect(records[1]?.type).toBe('warn');
    expect(records[1]?.args[0]).toBe(
      'POST /admin/works 409 8.1ms WORK_TITLE_CONFLICT req=e5f6g7h8',
    );
    expect(records[2]?.type).toBe('error');
    expect(records[2]?.tag).toBe('ErrorHandlerService');
    expect(records[2]?.args[2]).toBeInstanceOf(Error);

    emitDevLog(
      instance,
      {
        event: 'mail.local.sent',
        to: 'reader@example.com',
        subject: 'moelian 注册验证码',
        text: 'moelian 注册验证码：482913（10 分钟内有效）。非本人操作请忽略。',
      },
      'info',
    );
    expect(records).toHaveLength(4);
    expect(records[3]?.type).toBe('info');
    expect(records[3]?.tag).toBe('mail');
    expect(records[3]?.args[0]).toBe(
      'reader@example.com · moelian 注册验证码：482913（10 分钟内有效）。非本人操作请忽略。',
    );
  });

  it('通过 consola 输出友好的启动错误诊断', () => {
    const { instance, records } = createRecordingConsole();
    logStartupError(
      new ZodError([{ code: 'custom', path: ['DATABASE_URL'], message: '必须提供 DATABASE_URL' }]),
      instance,
    );
    logStartupError(
      Object.assign(new Error('listen EADDRINUSE :::3001'), { code: 'EADDRINUSE' }),
      instance,
    );

    expect(records).toHaveLength(2);
    expect(String(records[0]?.args[0])).toContain('DATABASE_URL: 必须提供 DATABASE_URL');
    expect(String(records[1]?.args[0])).toContain('监听端口已被占用');
  });
});
