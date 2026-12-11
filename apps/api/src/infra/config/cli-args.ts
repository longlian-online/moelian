import { parseArgs } from 'node:util';

export interface ParsedCliArgs {
  readonly help: boolean;
  readonly envOverrides: Readonly<Record<string, string>>;
}

const CLI_OPTIONS = {
  docs: { type: 'boolean' },
  verbose: { type: 'boolean', short: 'v' },
  'json-logs': { type: 'boolean' },
  cron: { type: 'boolean' },
  port: { type: 'string', short: 'p' },
  host: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export const formatCliHelp = (): string =>
  [
    '用法: pnpm -F @moelian/api dev -- [选项]',
    '',
    '选项（优先级高于 .env 与环境变量）:',
    '  --docs / --no-docs            启用或关闭 /docs 与 /openapi.json（开发态默认启用）',
    '  -v, --verbose                 输出 debug 日志并展开 NestJS 启动路由映射',
    '  --json-logs / --no-json-logs  强制切换控制台日志为 JSON 或可读格式',
    '  --cron / --no-cron            启用或关闭后台定时任务（覆盖 CRON_ENABLED）',
    '  -p, --port <port>             指定监听端口（覆盖 API_PORT）',
    '  --host <host>                 指定监听地址（覆盖 API_HOST）',
    '  -h, --help                    显示帮助信息',
  ].join('\n');

export const parseCliArgs = (argv: ReadonlyArray<string>): ParsedCliArgs => {
  const normalizedArgv = argv[0] === '--' ? argv.slice(1) : [...argv];
  const { values } = parseArgs({
    args: normalizedArgv,
    options: CLI_OPTIONS,
    allowNegative: true,
    allowPositionals: false,
    strict: true,
  });

  const envOverrides: Record<string, string> = {};
  if (values.docs !== undefined) {
    envOverrides.DOCS_ENABLED = values.docs ? 'true' : 'false';
  }
  if (values.verbose === true) {
    envOverrides.LOG_LEVEL = 'debug';
  }
  if (values['json-logs'] !== undefined) {
    envOverrides.LOG_FORMAT = values['json-logs'] ? 'json' : 'pretty';
  }
  if (values.cron !== undefined) {
    envOverrides.CRON_ENABLED = values.cron ? 'true' : 'false';
  }
  if (values.port !== undefined) {
    envOverrides.API_PORT = values.port;
  }
  if (values.host !== undefined) {
    envOverrides.API_HOST = values.host;
  }

  return Object.freeze({
    help: values.help === true,
    envOverrides: Object.freeze(envOverrides),
  });
};
