import { relative } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

import { log, note } from '@clack/prompts';
import { execa } from 'execa';
import type { ResultPromise } from 'execa';
import pc from 'picocolors';

import { DEV_SEED_ACCOUNTS } from '../seed/accounts.mts';
import { DevCliError, MANAGED_CHILD_ENV_KEYS } from './profile.mts';
import type { DevAppName, ResolvedDevProfile } from './profile.mts';
import { isPortInUse, waitForHttpReady } from './runtime.mts';

interface ManagedProcess {
  app: DevAppName;
  child: ResultPromise;
  exited: boolean;
}

const APP_TAG_STYLE: Readonly<Record<DevAppName, (label: string) => string>> = {
  api: (label) => pc.cyan(label),
  admin: (label) => pc.magenta(label),
  main: (label) => pc.blue(label),
};

const pipePrefixedLines = (
  stream: Readable | null | undefined,
  app: DevAppName,
  target: NodeJS.WriteStream,
): void => {
  if (!stream) return;
  const tag = APP_TAG_STYLE[app](`[${app.padEnd(5)}]`);
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  rl.on('line', (line) => {
    target.write(`${tag} ${line}\n`);
  });
};

const buildCleanChildEnv = (envOverrides: Record<string, string>): NodeJS.ProcessEnv => {
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  // 清除宿主 Shell 可能残留的受管环境变量，避免在 --no-gateway 或切换 local/sit 时串味。
  for (const key of MANAGED_CHILD_ENV_KEYS) {
    Reflect.deleteProperty(childEnv, key);
  }
  Object.assign(childEnv, envOverrides);
  if (process.env.NO_COLOR === undefined) {
    childEnv.FORCE_COLOR = '1';
  }
  return childEnv;
};

const renderSummaryCard = (profile: ResolvedDevProfile): void => {
  const isSit = profile.plan.env === 'sit' || profile.plan.apiMode === 'sit';
  const lines: Array<string> = [];

  if (profile.plan.apps.includes('admin')) {
    lines.push(`Admin:    ${pc.bold(profile.urls.admin)}`);
  }
  if (profile.plan.apps.includes('api') || profile.plan.apiMode === 'sit') {
    lines.push(`API:      ${pc.bold(profile.urls.api)}`);
  }
  if (profile.plan.apps.includes('api')) {
    lines.push(`Docs:     ${profile.urls.docs}`);
  }
  if (profile.plan.apps.includes('main')) {
    lines.push(`Main:     ${pc.bold(profile.urls.main)}`);
  }

  lines.push('');

  if (isSit) {
    if (profile.plan.apiMode === 'sit') {
      lines.push(`Mode:     ${pc.yellow('Vite /api proxy -> SIT API (no containers)')}`);
    } else {
      lines.push(
        `Remote:   ${pc.yellow(profile.sitSummary?.dbHost ?? 'SIT')} · COS ${pc.yellow(profile.sitSummary?.cosBucket ?? '-')}`,
      );
      lines.push(`Guards:   ${pc.yellow('migrate / seed / reset disabled')}`);
    }
    lines.push(
      `Gateway:  ${profile.useGateway ? 'OrbStack HTTPS (*.moelian.orb.local)' : 'localhost'}`,
    );
    note(lines.join('\n'), pc.bgYellow(pc.black(' SIT · REMOTE ENVIRONMENT ')));
    return;
  }

  lines.push(
    `Gateway:  ${profile.useGateway ? pc.green('OrbStack HTTPS (*.moelian.orb.local)') : pc.yellow('localhost (Vite /api proxy)')}`,
  );
  if (profile.plan.apps.includes('api')) {
    const storagePath = relative(profile.repoRoot, profile.localStorageDir) || '.';
    lines.push(`Storage:  local (${storagePath})`);
    lines.push(`Codes:    ${profile.apiEnv.REDIS_URL ? 'Redis' : 'PostgreSQL'}`);
    if (profile.apiEnv.MAIL_DRIVER === 'file') {
      lines.push('Mail:     .local/mail/ (development inbox)');
    } else if (profile.apiEnv.MAIL_DRIVER === 'smtp') {
      lines.push('Mail:     SMTP');
    }
    lines.push(
      `Login:    ${pc.green(`${DEV_SEED_ACCOUNTS.admin.username} / ${DEV_SEED_ACCOUNTS.admin.password}`)}  ${pc.dim(`(${DEV_SEED_ACCOUNTS.editor.username} / ${DEV_SEED_ACCOUNTS.editor.password})`)}`,
    );
  }
  lines.push(pc.dim('Ctrl+C to stop · pnpm dev down to stop containers'));
  note(lines.join('\n'), pc.green('moelian dev ready'));
};

const signalProcessTree = (proc: ManagedProcess, signal: NodeJS.Signals): void => {
  if (proc.exited) return;
  const pid = proc.child.pid;
  if (process.platform !== 'win32' && pid !== undefined) {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // pass
    }
  }
  proc.child.kill(signal);
};

const terminateChildren = async (processes: Array<ManagedProcess>): Promise<void> => {
  for (const proc of processes) {
    signalProcessTree(proc, 'SIGTERM');
  }

  const waitAll = Promise.allSettled(processes.map((proc) => proc.child));
  const forceKillTimer = setTimeout(() => {
    for (const proc of processes) {
      signalProcessTree(proc, 'SIGKILL');
    }
  }, 5000);
  forceKillTimer.unref();

  await waitAll;
  clearTimeout(forceKillTimer);
};

export const runDevProcesses = async (profile: ResolvedDevProfile): Promise<void> => {
  const processes: Array<ManagedProcess> = [];
  const abortController = new AbortController();
  let exitCode = 0;

  const isShuttingDown = (): boolean => abortController.signal.aborted;

  const requestShutdown = (code: number): void => {
    if (abortController.signal.aborted) return;
    exitCode = code;
    abortController.abort();
  };

  const onSignal = (): void => {
    log.info('Stopping dev servers...');
    requestShutdown(0);
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const spawnManaged = (
    app: DevAppName,
    args: Array<string>,
    envOverrides: Record<string, string>,
  ): ManagedProcess => {
    const child = execa('pnpm', args, {
      cwd: profile.repoRoot,
      env: buildCleanChildEnv(envOverrides),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      reject: false,
      detached: process.platform !== 'win32',
      killSignal: 'SIGTERM',
    });
    pipePrefixedLines(child.stdout, app, process.stdout);
    pipePrefixedLines(child.stderr, app, process.stderr);

    const managed: ManagedProcess = { app, child, exited: false };
    void child.finally(() => {
      managed.exited = true;
    });
    processes.push(managed);
    return managed;
  };

  // 使用局部 probeSettled 标志确保就绪后或终止期间不会因悬空 Promise 抛出未捕获拒绝。
  const waitForProcessReady = async (
    proc: ManagedProcess,
    probeTarget: string | Array<string>,
    options: { timeoutMs: number; acceptAnyResponse?: boolean },
  ): Promise<void> => {
    let probeSettled = false;
    const watchEarlyExit = async (): Promise<void> => {
      const res = await proc.child;
      if (probeSettled || isShuttingDown()) {
        return;
      }
      throw new DevCliError(`${proc.app} exited before ready (code ${res.exitCode ?? 'unknown'})`);
    };

    try {
      await Promise.race([
        waitForHttpReady(probeTarget, {
          timeoutMs: options.timeoutMs,
          signal: abortController.signal,
          acceptAnyResponse: options.acceptAnyResponse,
        }),
        watchEarlyExit(),
      ]);
    } finally {
      probeSettled = true;
    }
  };

  const watchUnexpectedExit = async (proc: ManagedProcess): Promise<void> => {
    const res = await proc.child;
    if (!isShuttingDown()) {
      log.error(`${proc.app} exited unexpectedly (code ${res.exitCode ?? 'unknown'})`);
      const code = typeof res.exitCode === 'number' && res.exitCode !== 0 ? res.exitCode : 1;
      requestShutdown(code);
    }
  };

  try {
    for (const app of profile.plan.apps) {
      const port = profile.ports[app];
      // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序检查各应用目标端口，尽早拦截端口冲突
      if (await isPortInUse(port)) {
        throw new DevCliError(`Port ${port} (${app}) is already in use`);
      }
    }

    if (profile.plan.apps.includes('api')) {
      const apiProc = spawnManaged('api', ['-F', '@moelian/api', 'dev'], profile.apiEnv);
      await waitForProcessReady(apiProc, `http://127.0.0.1:${profile.ports.api}/healthz`, {
        timeoutMs: 45_000,
      });
    }

    if (!isShuttingDown() && profile.plan.apps.includes('admin')) {
      const adminProc = spawnManaged(
        'admin',
        ['-F', '@moelian/admin', 'dev', '--', '--clearScreen', 'false'],
        profile.adminEnv,
      );
      await waitForProcessReady(
        adminProc,
        [`http://127.0.0.1:${profile.ports.admin}/`, `http://[::1]:${profile.ports.admin}/`],
        {
          timeoutMs: 30_000,
          acceptAnyResponse: true,
        },
      );
    }

    if (!isShuttingDown() && profile.plan.apps.includes('main')) {
      const mainProc = spawnManaged('main', ['-F', '@moelian/main', 'dev'], profile.mainEnv);
      await waitForProcessReady(mainProc, `http://127.0.0.1:${profile.ports.main}/`, {
        timeoutMs: 60_000,
        acceptAnyResponse: true,
      });
    }

    if (!isShuttingDown()) {
      renderSummaryCard(profile);

      await Promise.race([
        new Promise<void>((resolve) => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true });
        }),
        ...processes.map((proc) => watchUnexpectedExit(proc)),
      ]);
    }
  } finally {
    abortController.abort();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await terminateChildren(processes);
  }

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
};
