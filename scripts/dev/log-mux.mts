import { createWriteStream, mkdirSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import pc from 'picocolors';

import type { DevAppName } from './profile.mts';

export type LogSeverity = 'error' | 'warn' | 'info';
export type LogMuxView = 'all' | 'errors' | DevAppName;

export interface LogEntry {
  app: DevAppName;
  stream: 'stdout' | 'stderr';
  raw: string;
  severity: LogSeverity;
  noise: boolean;
}

export interface LogMuxWriter {
  write: (chunk: string) => unknown;
}

export interface DevLogMultiplexerOptions {
  apps: Array<DevAppName>;
  verbose: boolean;
  logDir?: string;
  maxLinesPerApp?: number;
  output?: LogMuxWriter;
}

const DEFAULT_MAX_LINES_PER_APP = 1000;
const CLEAR_SCREEN_SEQUENCE = '\x1b[2J\x1b[H';

const COMMAND_ECHO_PATTERN = /^\$\s+(?:node|vite|nuxt)\b/;
const VITE_PREFIX_PATTERN = /^\d{1,2}:\d{2}:\d{2}(?:\s+[AP]M)?\s+\[vite\]\s+/;
const ERROR_PATTERN =
  /\b(?:ERROR|FATAL|ERR_[A-Z0-9_]+|Unhandled|TypeError|ReferenceError|SyntaxError|ZodError|EADDRINUSE|ECONNREFUSED)\b|✖|\s5\d{2}\s|^\s+at\s+/;
const WARN_PATTERN = /\bWARN(?:ING)?\b|⚠|\s4\d{2}\s/;
const BENIGN_STDERR_PATTERN =
  /^(?:[ℹ✔◐]|\[nitro\]|Nuxt\s|Vite\s|\(node:\d+\)\s+ExperimentalWarning)/;

const APP_HOTKEY: Readonly<Record<DevAppName, string>> = {
  api: '1',
  admin: '2',
  main: '3',
};

const APP_TAG_STYLE: Readonly<Record<DevAppName, (label: string) => string>> = {
  api: (label) => pc.cyan(label),
  admin: (label) => pc.magenta(label),
  main: (label) => pc.blue(label),
};

export const classifyLogLine = (
  stream: 'stdout' | 'stderr',
  raw: string,
): { severity: LogSeverity; noise: boolean } => {
  const plain = stripVTControlCharacters(raw).trim();
  const noise = plain.length === 0 || COMMAND_ECHO_PATTERN.test(plain);

  if (ERROR_PATTERN.test(plain)) {
    return { severity: 'error', noise };
  }
  if (WARN_PATTERN.test(plain)) {
    return { severity: 'warn', noise };
  }
  if (stream === 'stderr' && plain.length > 0 && !BENIGN_STDERR_PATTERN.test(plain)) {
    return { severity: 'warn', noise };
  }
  return { severity: 'info', noise };
};

export const shouldEmitInView = (entry: LogEntry, view: LogMuxView, verbose: boolean): boolean => {
  if (view === 'errors') {
    return entry.severity === 'error' || entry.severity === 'warn';
  }
  if (view === 'all') {
    return verbose || !entry.noise;
  }
  return entry.app === view && (verbose || !entry.noise);
};

export const normalizeDisplayLine = (app: DevAppName, raw: string): string => {
  if (app !== 'admin') return raw;
  const plain = stripVTControlCharacters(raw);
  if (!VITE_PREFIX_PATTERN.test(plain)) return raw;
  const rest = plain.replace(VITE_PREFIX_PATTERN, '');
  return rest.includes('hmr update') ? pc.dim(rest) : rest;
};

export const formatLogLine = (
  entry: LogEntry,
  view: LogMuxView,
  appCount: number,
  maxAppLength = 5,
): string => {
  const display = normalizeDisplayLine(entry.app, entry.raw);
  if (appCount <= 1 || view === entry.app) {
    return `${display}\n`;
  }
  const tag = APP_TAG_STYLE[entry.app](`[${entry.app}]`);
  const pad = ' '.repeat(Math.max(0, maxAppLength - entry.app.length));
  return `${tag}${pad} ${display}\n`;
};

const highlightKey = (key: string, label: string, active: boolean): string =>
  active ? pc.bold(pc.cyan(`[${key}] ${label}`)) : `${pc.dim(`[${key}]`)} ${label}`;

export const formatShortcutLines = (
  apps: Array<DevAppName>,
  activeView: LogMuxView,
): [string, string] => {
  const viewParts: Array<string> = [];
  if (apps.length > 1) {
    viewParts.push(highlightKey('a', 'all', activeView === 'all'));
    for (const app of apps) {
      viewParts.push(highlightKey(APP_HOTKEY[app], app, activeView === app));
    }
  } else if (apps[0] !== undefined) {
    viewParts.push(highlightKey('a', apps[0], activeView === apps[0]));
  }
  viewParts.push(highlightKey('e', 'errors', activeView === 'errors'));

  const actionParts = [
    `${pc.dim('[r]')} restart`,
    `${pc.dim('[u]')} urls`,
    `${pc.dim('[c]')} clear`,
    `${pc.dim('[h]')} help`,
    `${pc.dim('[q]')} quit`,
  ];
  return [viewParts.join('  '), actionParts.join('  ')];
};

export const formatShortcutBar = (apps: Array<DevAppName>, activeView: LogMuxView): string =>
  formatShortcutLines(apps, activeView).join('  ');

export class DevLogMultiplexer {
  private readonly apps: Array<DevAppName>;
  private readonly maxAppLength: number;
  private readonly verbose: boolean;
  private readonly maxLinesPerApp: number;
  private readonly output: LogMuxWriter;
  private readonly buffers = new Map<DevAppName, Array<LogEntry>>();
  private readonly timeline: Array<LogEntry> = [];
  private readonly fileStreams = new Map<DevAppName, WriteStream>();
  private readonly bootingApps = new Set<DevAppName>();
  private view: LogMuxView;
  private live = false;

  constructor(options: DevLogMultiplexerOptions) {
    this.apps = [...options.apps];
    this.maxAppLength = this.apps.reduce((max, app) => Math.max(max, app.length), 0);
    this.verbose = options.verbose;
    this.maxLinesPerApp = options.maxLinesPerApp ?? DEFAULT_MAX_LINES_PER_APP;
    this.output = options.output ?? process.stdout;
    this.view = this.apps.length === 1 && this.apps[0] !== undefined ? this.apps[0] : 'all';

    for (const app of this.apps) {
      this.buffers.set(app, []);
      this.bootingApps.add(app);
    }

    if (options.logDir !== undefined) {
      try {
        mkdirSync(options.logDir, { recursive: true });
        for (const app of this.apps) {
          const fileStream = createWriteStream(join(options.logDir, `${app}.log`), { flags: 'w' });
          fileStream.on('error', () => {
            // pass
          });
          this.fileStreams.set(app, fileStream);
        }
      } catch {
        // pass
      }
    }
  }

  getView(): LogMuxView {
    return this.view;
  }

  isLive(): boolean {
    return this.live;
  }

  push(app: DevAppName, stream: 'stdout' | 'stderr', raw: string): void {
    const { severity, noise } = classifyLogLine(stream, raw);
    const entry: LogEntry = { app, stream, raw, severity, noise };

    const appBuffer = this.buffers.get(app);
    if (appBuffer) {
      appBuffer.push(entry);
      if (appBuffer.length > this.maxLinesPerApp) {
        appBuffer.splice(0, appBuffer.length - this.maxLinesPerApp);
      }
    }

    this.timeline.push(entry);
    const maxTimeline = this.maxLinesPerApp * Math.max(1, this.apps.length);
    if (this.timeline.length > maxTimeline) {
      this.timeline.splice(0, this.timeline.length - maxTimeline);
    }

    const fileStream = this.fileStreams.get(app);
    if (fileStream && !fileStream.destroyed) {
      fileStream.write(`${stripVTControlCharacters(raw)}\n`);
    }

    if (
      this.live &&
      !this.bootingApps.has(app) &&
      shouldEmitInView(entry, this.view, this.verbose)
    ) {
      this.output.write(formatLogLine(entry, this.view, this.apps.length, this.maxAppLength));
    }
  }

  getBufferedEntries(target: LogMuxView): Array<LogEntry> {
    const source =
      target === 'all' || target === 'errors' ? this.timeline : (this.buffers.get(target) ?? []);
    return source.filter((entry) => shouldEmitInView(entry, target, this.verbose));
  }

  dumpBootBuffer(app: DevAppName): void {
    const entries = this.buffers.get(app) ?? [];
    if (entries.length === 0) return;
    this.output.write(`\n${pc.red(`── ${app} startup output ──`)}\n`);
    for (const entry of entries) {
      this.output.write(`${entry.raw}\n`);
    }
  }

  clearBuffer(app: DevAppName): void {
    this.buffers.set(app, []);
    for (let i = this.timeline.length - 1; i >= 0; i -= 1) {
      if (this.timeline[i]?.app === app) {
        this.timeline.splice(i, 1);
      }
    }
  }

  markAppBooting(app: DevAppName): void {
    this.bootingApps.add(app);
    this.clearBuffer(app);
  }

  /** 启动就绪后剥离启动期 info 横幅噪音，仅保留启动期告警/错误与后续运行期日志。 */
  markAppReady(app: DevAppName): void {
    this.bootingApps.delete(app);
    if (this.verbose) return;
    const appBuffer = this.buffers.get(app);
    if (appBuffer) {
      this.buffers.set(
        app,
        appBuffer.filter((entry) => entry.severity !== 'info'),
      );
    }
    for (let i = this.timeline.length - 1; i >= 0; i -= 1) {
      const item = this.timeline[i];
      if (item?.app === app && item.severity === 'info') {
        this.timeline.splice(i, 1);
      }
    }
  }

  enterLiveMode(): void {
    this.live = true;
  }

  pauseLive(): void {
    this.live = false;
  }

  switchView(nextView: LogMuxView): void {
    if (nextView !== 'all' && nextView !== 'errors' && !this.apps.includes(nextView)) {
      return;
    }
    if (nextView === 'all' && this.apps.length === 1 && this.apps[0] !== undefined) {
      this.view = this.apps[0];
    } else {
      this.view = nextView;
    }

    const entries = this.getBufferedEntries(this.view);
    this.output.write(CLEAR_SCREEN_SEQUENCE);
    this.writeViewHeader(entries.length);
    for (const entry of entries) {
      this.output.write(formatLogLine(entry, this.view, this.apps.length, this.maxAppLength));
    }
  }

  clearScreen(): void {
    this.output.write(CLEAR_SCREEN_SEQUENCE);
    this.writeViewHeader();
  }

  printHelp(): void {
    this.output.write(`${pc.dim('keys:')} ${formatShortcutBar(this.apps, this.view)}\n`);
  }

  writeNotice(message: string): void {
    this.output.write(`${pc.cyan('◆')} ${message}\n`);
  }

  close(): void {
    for (const stream of this.fileStreams.values()) {
      if (!stream.destroyed) {
        stream.end();
      }
    }
    this.fileStreams.clear();
  }

  private writeViewHeader(replayedCount?: number): void {
    const label =
      this.view === 'all'
        ? 'all services'
        : this.view === 'errors'
          ? 'warnings & errors'
          : `${this.view} logs`;
    const suffix = replayedCount !== undefined ? pc.dim(` (${replayedCount} lines)`) : '';
    this.output.write(`${pc.bold(`── ${label} ──`)}${suffix}\n`);
    this.printHelp();
    this.output.write('\n');
  }
}
