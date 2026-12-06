import { lookup } from 'node:dns/promises';
import { createConnection } from 'node:net';

import { execa } from 'execa';

export type ContainerRuntime = 'orbstack' | 'docker' | 'none';

export interface RuntimeProbeResult {
  readonly containerRuntime: ContainerRuntime;
  readonly dockerAvailable: boolean;
  readonly composeAvailable: boolean;
  readonly orbstackCliAvailable: boolean;
  readonly orbstackHttpsEnabled: boolean;
  readonly nodeVersion: string;
  readonly pnpmVersion: string | null;
}

export const isHostnameResolvable = async (hostname: string): Promise<boolean> => {
  try {
    await lookup(hostname);
    return true;
  } catch {
    return false;
  }
};

const probeTcpPort = (port: number, host: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection({ port, host });
    let settled = false;
    const finish = (inUse: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });

export const isPortInUse = async (port: number, host?: string): Promise<boolean> => {
  if (host !== undefined) {
    return probeTcpPort(port, host);
  }
  const [ipv4, ipv6] = await Promise.all([
    probeTcpPort(port, '127.0.0.1'),
    probeTcpPort(port, '::1'),
  ]);
  return ipv4 || ipv6;
};

const sleepWithAbort = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export const waitForHttpReady = async (
  target: string | ReadonlyArray<string>,
  options: {
    readonly timeoutMs?: number;
    readonly intervalMs?: number;
    readonly signal?: AbortSignal;
    readonly acceptAnyResponse?: boolean;
  } = {},
): Promise<void> => {
  const urls = typeof target === 'string' ? [target] : target;
  const timeoutMs = options.timeoutMs ?? 45_000;
  const intervalMs = options.intervalMs ?? 250;
  const acceptAnyResponse = options.acceptAnyResponse ?? false;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (options.signal?.aborted) {
      return;
    }
    for (const url of urls) {
      if (options.signal?.aborted) {
        return;
      }
      try {
        const probeSignal = options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(1500)])
          : AbortSignal.timeout(1500);
        // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序轮询服务健康探针直至就绪
        const response = await fetch(url, { signal: probeSignal });
        if (acceptAnyResponse || response.ok) {
          return;
        }
      } catch {
        // pass
      }
    }
    if (options.signal?.aborted) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- 轮询间隔休眠
    await sleepWithAbort(intervalMs, options.signal);
  }

  throw new Error(
    `Timed out waiting for ${urls[0] ?? 'service'} (${Math.round(timeoutMs / 1000)}s)`,
  );
};

export const detectRuntime = async (): Promise<RuntimeProbeResult> => {
  const [dockerInfo, composeInfo, orbStatus, orbHttps, pnpmInfo] = await Promise.all([
    execa('docker', ['info', '--format', '{{.OperatingSystem}}|{{.Name}}'], {
      reject: false,
      timeout: 4000,
    }),
    execa('docker', ['compose', 'version'], {
      reject: false,
      timeout: 4000,
    }),
    execa('orb', ['status'], {
      reject: false,
      timeout: 3000,
    }),
    execa('orb', ['config', 'get', 'network.https'], {
      reject: false,
      timeout: 3000,
    }),
    execa('pnpm', ['--version'], {
      reject: false,
      timeout: 3000,
    }),
  ]);

  const dockerAvailable = dockerInfo.exitCode === 0;
  const composeAvailable = composeInfo.exitCode === 0;
  const orbstackCliAvailable = orbStatus.exitCode === 0;
  const dockerText = `${dockerInfo.stdout} ${dockerInfo.stderr}`.toLowerCase();
  const orbRunning =
    orbstackCliAvailable &&
    `${orbStatus.stdout} ${orbStatus.stderr}`.toLowerCase().includes('running');
  const isOrbStackDocker = dockerAvailable && (dockerText.includes('orbstack') || orbRunning);
  const orbstackHttpsEnabled =
    orbHttps.exitCode === 0 && orbHttps.stdout.trim().toLowerCase() !== 'false';

  let containerRuntime: ContainerRuntime = 'none';
  if (isOrbStackDocker) {
    containerRuntime = 'orbstack';
  } else if (dockerAvailable) {
    containerRuntime = 'docker';
  }

  return {
    containerRuntime,
    dockerAvailable,
    composeAvailable,
    orbstackCliAvailable,
    orbstackHttpsEnabled,
    nodeVersion: process.version,
    pnpmVersion: pnpmInfo.exitCode === 0 ? pnpmInfo.stdout.trim() : null,
  };
};
