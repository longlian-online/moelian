import { spawnSync } from 'node:child_process';
import { relative, resolve } from 'node:path';
import { createInterface, emitKeypressEvents } from 'node:readline';
import type { Key } from 'node:readline';
import type { Readable } from 'node:stream';

import { log, note, spinner } from '@clack/prompts';
import { execa } from 'execa';
import type { ResultPromise } from 'execa';
import pc from 'picocolors';

import { nonEmptyEnv } from '../local-env.mts';
import { DEV_SEED_ACCOUNTS } from '../seed/accounts.mts';
import { DevLogMultiplexer, formatShortcutLines } from './log-mux.mts';
import { DevCliError, isManagedChildEnvKey } from './profile.mts';
import type { DevAppName, ResolvedDevProfile } from './profile.mts';
import { isPortInUse, waitForHttpReady } from './runtime.mts';

interface ManagedProcess {
  app: DevAppName;
  child: ResultPromise;
  exited: boolean;
  restarting: boolean;
}

interface AppLaunchSpec {
  args: Array<string>;
  env: Record<string, string>;
  probeTarget: string | Array<string>;
  timeoutMs: number;
  acceptAnyResponse?: boolean;
}

const buildCleanChildEnv = (envOverrides: Record<string, string>): NodeJS.ProcessEnv => {
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  // 按受管前缀与键集合清除宿主 Shell 残留变量，避免跨环境切换串味。
  for (const key of Object.keys(childEnv)) {
    if (isManagedChildEnvKey(key)) {
      Reflect.deleteProperty(childEnv, key);
    }
  }
  Object.assign(childEnv, envOverrides);
  if (process.env.NO_COLOR === undefined) {
    childEnv.FORCE_COLOR = '1';
  }
  return childEnv;
};

const getLaunchSpec = (profile: ResolvedDevProfile, app: DevAppName): AppLaunchSpec => {
  if (app === 'api') {
    return {
      args: ['--silent', '-F', '@moelian/api', 'dev'],
      env: profile.apiEnv,
      probeTarget: `http://127.0.0.1:${profile.ports.api}/healthz`,
      timeoutMs: 45_000,
    };
  }
  if (app === 'admin') {
    return {
      args: ['--silent', '-F', '@moelian/admin', 'dev', '--', '--clearScreen', 'false'],
      env: profile.adminEnv,
      probeTarget: [
        `http://127.0.0.1:${profile.ports.admin}/`,
        `http://[::1]:${profile.ports.admin}/`,
      ],
      timeoutMs: 30_000,
      acceptAnyResponse: true,
    };
  }
  return {
    args: ['--silent', '-F', '@moelian/main', 'dev'],
    env: profile.mainEnv,
    // Nuxt 启动期会先返回 503 加载页，探测零 API 依赖的 /robots.txt 200 确保 Nitro 已真实就绪。
    probeTarget: `http://127.0.0.1:${profile.ports.main}/robots.txt`,
    timeoutMs: 60_000,
  };
};

const pipeLinesToMux = (
  stream: Readable | null | undefined,
  app: DevAppName,
  streamName: 'stdout' | 'stderr',
  mux: DevLogMultiplexer,
): void => {
  if (!stream) return;
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  rl.on('line', (line) => {
    mux.push(app, streamName, line);
  });
};

const formatMailSummary = (profile: ResolvedDevProfile): string => {
  if (profile.mailDriver === 'file') {
    const mailPath = relative(profile.repoRoot, profile.localMailDir) || '.';
    return `${mailPath}/ (development inbox)`;
  }
  if (profile.mailDriver === 'smtp') {
    const smtpHost = nonEmptyEnv(profile.apiEnv.SMTP_HOST);
    return smtpHost ? `SMTP (${smtpHost})` : 'SMTP';
  }
  return profile.mailDriver;
};

const renderSummaryCard = (
  profile: ResolvedDevProfile,
  options: { externalLocalApiReady?: boolean; interactiveKeys: boolean },
): void => {
  const hasApi = profile.plan.apps.includes('api');
  const hasAdmin = profile.plan.apps.includes('admin');
  const hasMain = profile.plan.apps.includes('main');
  const lines: Array<string> = [];

  lines.push(`Env:      ${pc.cyan(profile.envSourceLabel)}`);

  if (hasAdmin) {
    const targetNote = profile.proxyTargets.admin
      ? pc.yellow(` (/api proxy -> ${profile.proxyTargets.admin})`)
      : hasApi
        ? pc.dim(' (-> local API)')
        : '';
    lines.push(`Admin:    ${pc.bold(profile.urls.admin)}${targetNote}`);
  }
  if (hasMain) {
    const targetNote = profile.proxyTargets.main
      ? pc.yellow(` (/api proxy -> ${profile.proxyTargets.main})`)
      : hasApi
        ? pc.dim(' (-> local API)')
        : '';
    lines.push(`Main:     ${pc.bold(profile.urls.main)}${targetNote}`);
  }
  if (hasApi) {
    const apiTarget = profile.remoteSummary?.dbHost
      ? pc.yellow(` (-> ${profile.remoteSummary.dbHost})`)
      : '';
    lines.push(`API:      ${pc.bold(profile.urls.api)}${apiTarget}`);
    lines.push(`Docs:     ${profile.urls.docs}`);
  } else if (profile.expectsExternalLocalApi) {
    const statusHint =
      options.externalLocalApiReady === false
        ? pc.yellow(' (not listening yet — start api separately or include --api)')
        : pc.dim(' (external local API)');
    lines.push(`API:      ${profile.urls.api}${statusHint}`);
  }

  lines.push('');

  if (profile.isRemoteMode) {
    if (profile.remoteSummary?.dbHost) {
      const cosLabel = profile.remoteSummary.cosBucket
        ? ` · COS ${pc.yellow(profile.remoteSummary.cosBucket)}`
        : '';
      lines.push(`Remote:   ${pc.yellow(profile.remoteSummary.dbHost)}${cosLabel}`);
      lines.push(`Guards:   ${pc.yellow('remote DB detected · migrate / seed / reset locked')}`);
      lines.push(`Mail:     ${formatMailSummary(profile)}`);
    } else {
      lines.push(`Mode:     ${pc.yellow('frontend-only /api proxy (no containers)')}`);
    }
    lines.push(
      `Gateway:  ${profile.useGateway ? 'OrbStack HTTPS (*.moelian.orb.local)' : 'localhost'}`,
    );
  } else {
    lines.push(
      `Gateway:  ${profile.useGateway ? pc.green('OrbStack HTTPS (*.moelian.orb.local)') : pc.yellow('localhost')}`,
    );
    if (hasApi) {
      if (profile.storageDriver === 'local') {
        const storagePath = relative(profile.repoRoot, profile.localStorageDir) || '.';
        lines.push(`Storage:  local (${storagePath})`);
      } else {
        lines.push(`Storage:  ${profile.storageDriver}`);
      }
      lines.push(`Mail:     ${formatMailSummary(profile)}`);
      if (profile.canAutoMigrateAndSeed) {
        lines.push(
          `Login:    ${pc.green(`${DEV_SEED_ACCOUNTS.admin.username} / ${DEV_SEED_ACCOUNTS.admin.password}`)}`,
        );
        lines.push(
          `          ${pc.dim(`${DEV_SEED_ACCOUNTS.editor.username} / ${DEV_SEED_ACCOUNTS.editor.password} (editor)`)}`,
        );
      }
    }
  }

  lines.push(`Logs:     ${pc.dim('.local/logs/{' + profile.plan.apps.join(',') + '}.log')}`);
  if (options.interactiveKeys) {
    const initialView =
      profile.plan.apps.length === 1 && profile.plan.apps[0] !== undefined
        ? profile.plan.apps[0]
        : 'all';
    const [viewKeys, actionKeys] = formatShortcutLines(profile.plan.apps, initialView);
    lines.push(`Keys:     ${viewKeys}`);
    lines.push(`          ${actionKeys}`);
  } else {
    lines.push(pc.dim('Ctrl+C to stop · pnpm dev down to stop containers'));
  }

  const remoteBadge = profile.plan.env === 'env' ? 'REMOTE' : profile.plan.env.toUpperCase();
  const title = profile.isRemoteMode
    ? pc.bgYellow(
        pc.black(
          hasApi
            ? ` ${remoteBadge} · LOCAL API -> REMOTE INFRA `
            : ` ${remoteBadge} · REMOTE API PROXY `,
        ),
      )
    : pc.green('moelian dev ready');

  note(lines.join('\n'), title);
};

const signalProcessTree = (proc: ManagedProcess, signal: NodeJS.Signals): void => {
  if (proc.exited) return;
  const pid = proc.child.pid;
  if (pid !== undefined) {
    if (process.platform === 'win32') {
      // Windows 下 child.kill 仅结束顶层 pnpm 包装进程，需用 taskkill /T 清理整个子进程树。
      const result = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
      });
      if (result.status === 0) {
        return;
      }
    } else {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // pass
      }
    }
  }
  proc.child.kill(signal);
};

const terminateProcess = async (proc: ManagedProcess): Promise<void> => {
  signalProcessTree(proc, 'SIGTERM');
  const forceKillTimer = setTimeout(() => {
    signalProcessTree(proc, 'SIGKILL');
  }, 5000);
  forceKillTimer.unref();
  await Promise.allSettled([proc.child]);
  clearTimeout(forceKillTimer);
};

const terminateChildren = async (processes: Iterable<ManagedProcess>): Promise<void> => {
  const list = [...processes];
  for (const proc of list) {
    signalProcessTree(proc, 'SIGTERM');
  }

  const waitAll = Promise.allSettled(list.map((proc) => proc.child));
  const forceKillTimer = setTimeout(() => {
    for (const proc of list) {
      signalProcessTree(proc, 'SIGKILL');
    }
  }, 5000);
  forceKillTimer.unref();

  await waitAll;
  clearTimeout(forceKillTimer);
};

export const runDevProcesses = async (profile: ResolvedDevProfile): Promise<void> => {
  const processes = new Map<DevAppName, ManagedProcess>();
  const abortController = new AbortController();
  const interactiveKeys = process.stdin.isTTY && process.stdout.isTTY;
  const mux = new DevLogMultiplexer({
    apps: profile.plan.apps,
    verbose: profile.plan.verbose,
    logDir: resolve(profile.repoRoot, '.local', 'logs'),
  });

  let exitCode = 0;
  let isRestarting = false;
  let externalLocalApiReady: boolean | undefined;

  const isShuttingDown = (): boolean => abortController.signal.aborted;

  const requestShutdown = (code: number): void => {
    if (abortController.signal.aborted) return;
    exitCode = code;
    mux.pauseLive();
    abortController.abort();
  };

  const onSignal = (): void => {
    log.info('Stopping dev servers...');
    requestShutdown(0);
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const spawnManaged = (app: DevAppName): ManagedProcess => {
    const spec = getLaunchSpec(profile, app);
    const child = execa('pnpm', spec.args, {
      cwd: profile.repoRoot,
      env: buildCleanChildEnv(spec.env),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      reject: false,
      detached: process.platform !== 'win32',
      killSignal: 'SIGTERM',
    });

    pipeLinesToMux(child.stdout, app, 'stdout', mux);
    pipeLinesToMux(child.stderr, app, 'stderr', mux);

    const managed: ManagedProcess = { app, child, exited: false, restarting: false };
    processes.set(app, managed);

    const watchExit = async (): Promise<void> => {
      const res = await child;
      managed.exited = true;
      if (!managed.restarting && !isShuttingDown() && mux.isLive()) {
        log.error(`${app} exited unexpectedly (code ${res.exitCode ?? 'unknown'})`);
        const code = typeof res.exitCode === 'number' && res.exitCode !== 0 ? res.exitCode : 1;
        requestShutdown(code);
      }
    };
    void watchExit();

    return managed;
  };

  // 使用局部 probeSettled 标志确保就绪后或终止期间不会因悬空 Promise 抛出未捕获拒绝。
  const waitForProcessReady = async (proc: ManagedProcess, spec: AppLaunchSpec): Promise<void> => {
    let probeSettled = false;
    const watchEarlyExit = async (): Promise<void> => {
      const res = await proc.child;
      if (probeSettled || isShuttingDown() || proc.restarting) {
        return;
      }
      throw new DevCliError(`${proc.app} exited before ready (code ${res.exitCode ?? 'unknown'})`);
    };

    try {
      await Promise.race([
        waitForHttpReady(spec.probeTarget, {
          timeoutMs: spec.timeoutMs,
          signal: abortController.signal,
          acceptAnyResponse: spec.acceptAnyResponse,
        }),
        watchEarlyExit(),
      ]);
    } finally {
      probeSettled = true;
    }
  };

  const startAppWithSpinner = async (app: DevAppName): Promise<void> => {
    const spec = getLaunchSpec(profile, app);
    const startedAt = performance.now();
    const spin = spinner();
    spin.start(`Starting ${app}...`);
    const proc = spawnManaged(app);

    try {
      await waitForProcessReady(proc, spec);
      if (isShuttingDown()) {
        spin.stop(`Stopped ${app}`);
        return;
      }
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      mux.markAppReady(app);
      spin.stop(`${app} ready in ${elapsedMs}ms`);
    } catch (error: unknown) {
      spin.error(`${app} failed to start`);
      mux.dumpBootBuffer(app);
      throw error;
    }
  };

  const restartApps = async (targets: Array<DevAppName>): Promise<void> => {
    if (isRestarting || isShuttingDown()) return;
    isRestarting = true;
    try {
      for (const app of targets) {
        if (isShuttingDown()) break;
        mux.writeNotice(`Restarting ${app}...`);
        const existing = processes.get(app);
        if (existing) {
          existing.restarting = true;
          // oxlint-disable-next-line eslint/no-await-in-loop -- 串行重启目标服务以释放端口并等待就绪
          await terminateProcess(existing);
        }
        mux.markAppBooting(app);
        const spec = getLaunchSpec(profile, app);
        const startedAt = performance.now();
        const nextProc = spawnManaged(app);
        try {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 等待重启后服务就绪再继续下一个
          await waitForProcessReady(nextProc, spec);
          const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
          mux.markAppReady(app);
          mux.writeNotice(`${app} restarted in ${elapsedMs}ms`);
        } catch (error: unknown) {
          mux.dumpBootBuffer(app);
          log.error(error instanceof Error ? error.message : String(error));
        }
      }
    } finally {
      isRestarting = false;
    }
  };

  const onKeypress = (_str: string, key: Key | undefined): void => {
    if (!key || isShuttingDown()) return;
    if (key.ctrl && key.name === 'c') {
      log.info('Stopping dev servers...');
      requestShutdown(0);
      return;
    }

    const name = key.name ?? key.sequence;
    if (name === 'q') {
      log.info('Stopping dev servers...');
      requestShutdown(0);
      return;
    }
    if (name === 'a') {
      mux.switchView('all');
      return;
    }
    if (name === '1') {
      mux.switchView('api');
      return;
    }
    if (name === '2') {
      mux.switchView('admin');
      return;
    }
    if (name === '3') {
      mux.switchView('main');
      return;
    }
    if (name === 'e') {
      mux.switchView('errors');
      return;
    }
    if (name === 'c') {
      mux.clearScreen();
      return;
    }
    if (name === 'u') {
      renderSummaryCard(profile, { externalLocalApiReady, interactiveKeys });
      return;
    }
    if (name === 'h' || key.sequence === '?') {
      mux.printHelp();
      return;
    }
    if (name === 'r') {
      const currentView = mux.getView();
      const targets =
        currentView === 'api' || currentView === 'admin' || currentView === 'main'
          ? [currentView]
          : [...profile.plan.apps];
      void restartApps(targets);
    }
  };

  let rawModeAttached = false;

  try {
    for (const app of profile.plan.apps) {
      const port = profile.ports[app];
      // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序检查各应用目标端口，尽早拦截端口冲突
      if (await isPortInUse(port)) {
        throw new DevCliError(`Port ${port} (${app}) is already in use`);
      }
    }

    for (const app of profile.plan.apps) {
      if (isShuttingDown()) break;
      // oxlint-disable-next-line eslint/no-await-in-loop -- 串行启动并展示各服务就绪进度，保证 api 先于前端可用
      await startAppWithSpinner(app);
    }

    if (!isShuttingDown()) {
      if (profile.expectsExternalLocalApi) {
        externalLocalApiReady = await isPortInUse(profile.ports.api);
      }

      renderSummaryCard(profile, { externalLocalApiReady, interactiveKeys });
      mux.enterLiveMode();

      if (interactiveKeys) {
        emitKeypressEvents(process.stdin);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.on('keypress', onKeypress);
        rawModeAttached = true;
      }

      await new Promise<void>((resolvePromise) => {
        if (abortController.signal.aborted) {
          resolvePromise();
          return;
        }
        abortController.signal.addEventListener('abort', () => resolvePromise(), { once: true });
      });
    }
  } finally {
    abortController.abort();
    if (rawModeAttached) {
      process.stdin.off('keypress', onKeypress);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
      }
      process.stdin.pause();
    }
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await terminateChildren(processes.values());
    mux.close();
  }

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
};
