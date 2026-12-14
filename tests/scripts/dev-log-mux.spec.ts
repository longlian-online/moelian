import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  classifyLogLine,
  DevLogMultiplexer,
  formatLogLine,
  formatShortcutBar,
  normalizeDisplayLine,
  shouldEmitInView,
} from '../../scripts/dev/log-mux.mts';

describe('DevLogMultiplexer 与日志分类过滤', () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    const dirs = tempDirs.splice(0);
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('正确分类错误、告警、命令回显与空行', () => {
    expect(classifyLogLine('stdout', '   ')).toEqual({ severity: 'info', noise: true });
    expect(classifyLogLine('stdout', '$ vite -- --clearScreen false')).toEqual({
      severity: 'info',
      noise: true,
    });
    expect(classifyLogLine('stdout', 'GET /admin/works 200 12.1ms req=abcd1234')).toEqual({
      severity: 'info',
      noise: false,
    });
    expect(classifyLogLine('stdout', 'POST /admin/works 409 8.1ms')).toEqual({
      severity: 'warn',
      noise: false,
    });
    expect(classifyLogLine('stderr', 'TypeError: boom')).toEqual({
      severity: 'error',
      noise: false,
    });
    expect(classifyLogLine('stderr', 'ℹ Nuxt ready')).toEqual({
      severity: 'info',
      noise: false,
    });
  });

  it('按当前视图过滤日志，并在单应用或聚焦单服务时去掉前缀标签', () => {
    const apiEntry = {
      app: 'api' as const,
      stream: 'stdout' as const,
      raw: 'GET /public/works 200 8ms',
      severity: 'info' as const,
      noise: false,
    };
    const errEntry = {
      app: 'admin' as const,
      stream: 'stderr' as const,
      raw: 'ERROR failed to compile',
      severity: 'error' as const,
      noise: false,
    };

    expect(shouldEmitInView(apiEntry, 'all', false)).toBe(true);
    expect(shouldEmitInView(apiEntry, 'api', false)).toBe(true);
    expect(shouldEmitInView(apiEntry, 'admin', false)).toBe(false);
    expect(shouldEmitInView(apiEntry, 'errors', false)).toBe(false);
    expect(shouldEmitInView(errEntry, 'errors', false)).toBe(true);

    const formattedApi = formatLogLine(apiEntry, 'all', 2, 5);
    expect(stripVTControlCharacters(formattedApi)).toBe('[api]   GET /public/works 200 8ms\n');
    expect(formatLogLine(apiEntry, 'api', 2, 5)).toBe('GET /public/works 200 8ms\n');
    expect(formatLogLine(apiEntry, 'all', 1, 3)).toBe('GET /public/works 200 8ms\n');

    expect(
      normalizeDisplayLine('admin', '11:57:15 PM [vite] (client) hmr update /src/styles/app.css'),
    ).toContain('(client) hmr update /src/styles/app.css');
    expect(
      normalizeDisplayLine('admin', '11:57:15 PM [vite] (client) hmr update /src/styles/app.css'),
    ).not.toContain('[vite]');
    expect(normalizeDisplayLine('api', '11:57:15 PM [vite] untouched')).toBe(
      '11:57:15 PM [vite] untouched',
    );

    const multiBar = formatShortcutBar(['api', 'admin'], 'api');
    expect(multiBar).toContain('[a]');
    expect(multiBar).toContain('[1] api');
    expect(multiBar).toContain('[2]');
    expect(multiBar).not.toContain('[3]');

    const singleBar = formatShortcutBar(['main'], 'main');
    expect(singleBar).not.toContain('[1]');
    expect(singleBar).toContain('main');
  });

  it('启动期静默缓冲，失败可完整转储，就绪后清理启动 info 噪音并支持切视图与落盘日志', async () => {
    const logDir = await mkdtemp(join(tmpdir(), 'moelian-log-mux-'));
    tempDirs.push(logDir);

    const chunks: Array<string> = [];
    const mux = new DevLogMultiplexer({
      apps: ['api', 'admin'],
      verbose: false,
      logDir,
      maxLinesPerApp: 50,
      output: { write: (chunk) => chunks.push(chunk) },
    });

    // 启动期：输出被捕获但不直接打印
    mux.push('admin', 'stdout', 'VITE v8.4.1 ready in 400ms');
    mux.push('admin', 'stdout', 'WARN experimental plugin enabled');
    expect(chunks).toHaveLength(0);

    // 失败时可以转储完整启动输出
    mux.dumpBootBuffer('admin');
    expect(chunks.join('')).toContain('VITE v8.4.1 ready in 400ms');
    chunks.length = 0;

    // 就绪后剥离启动期 info 噪音，保留启动期 warn
    mux.markAppReady('api');
    mux.markAppReady('admin');
    mux.enterLiveMode();

    mux.push('api', 'stdout', 'GET /admin/works 200 10.1ms');
    mux.push('admin', 'stderr', 'ERROR transform failed');
    expect(chunks.join('')).toContain('[api]');
    expect(chunks.join('')).not.toContain('[api  ]');
    expect(chunks.join('')).toContain('GET /admin/works 200 10.1ms');
    expect(chunks.join('')).toContain('ERROR transform failed');

    // 切到 api 专属视图：清屏并仅回放无前缀 api 日志
    chunks.length = 0;
    mux.switchView('api');
    const apiScreen = chunks.join('');
    expect(apiScreen).toContain('api logs');
    expect(apiScreen).toContain('GET /admin/works 200 10.1ms\n');
    expect(apiScreen).not.toContain('[api]');
    expect(apiScreen).not.toContain('ERROR transform failed');

    // 切到 admin 视图：不包含被清理的启动横幅，保留启动期 warn 与运行期 error
    chunks.length = 0;
    mux.switchView('admin');
    const adminScreen = chunks.join('');
    expect(adminScreen).not.toContain('VITE v8.4.1 ready in 400ms');
    expect(adminScreen).toContain('WARN experimental plugin enabled');
    expect(adminScreen).toContain('ERROR transform failed');

    // 切到 errors 视图：仅显示 warn / error
    chunks.length = 0;
    mux.switchView('errors');
    const errScreen = chunks.join('');
    expect(errScreen).not.toContain('GET /admin/works 200 10.1ms');
    expect(errScreen).toContain('ERROR transform failed');

    // 落盘原始日志保留完整内容（包括启动横幅）
    mux.close();
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
    const adminLogFile = await readFile(join(logDir, 'admin.log'), 'utf8');
    expect(adminLogFile).toContain('VITE v8.4.1 ready in 400ms');
    expect(adminLogFile).toContain('ERROR transform failed');
  });
});
