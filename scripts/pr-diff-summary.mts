import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STICKY_COMMENT_MARKER = '<!-- moelian-pr-diff-summary -->';

export type DiffBucketKey = 'source' | 'schema' | 'tests' | 'tooling' | 'generated';

export interface DiffFileStat {
  path: string;
  added: number;
  deleted: number;
  binary: boolean;
}

export interface DiffBucketSummary {
  key: DiffBucketKey;
  label: string;
  files: number;
  binaryFiles: number;
  added: number;
  deleted: number;
  net: number;
}

export interface PrDiffReport {
  buckets: Array<DiffBucketSummary>;
  total: {
    files: number;
    binaryFiles: number;
    added: number;
    deleted: number;
    net: number;
  };
  handwritten: {
    files: number;
    added: number;
    deleted: number;
    net: number;
  };
  generatedFiles: Array<DiffFileStat>;
}

const BUCKET_META: ReadonlyArray<{ readonly key: DiffBucketKey; readonly label: string }> = [
  { key: 'source', label: '业务源码' },
  { key: 'schema', label: '契约与迁移源码' },
  { key: 'tests', label: '测试代码' },
  { key: 'tooling', label: '脚本、配置与文档' },
  { key: 'generated', label: '生成物与锁文件' },
];

const GENERATED_PATTERNS: ReadonlyArray<RegExp> = [
  /^pnpm-lock\.yaml$/,
  /^apps\/admin\/src\/routeTree\.gen\.ts$/,
  /^packages\/db\/src\/generated\/prisma8\//,
  /^packages\/db\/migrations\/snapshots\//,
  /^packages\/db\/migrations\/app\/[^/]+\/(?:ops|migration)\.json$/,
];

const TEST_PATTERNS: ReadonlyArray<RegExp> = [
  /^tests\//,
  /^(?:apps|packages)\/[^/]+\/tests\//,
  /\.(?:spec|test)\.(?:ts|tsx|mts|js|mjs)$/,
];

const SCHEMA_PATTERNS: ReadonlyArray<RegExp> = [
  /^packages\/db\/contract\//,
  /^packages\/db\/migrations\/app\//,
  /^packages\/db\/prisma\//,
];

const SOURCE_PATTERNS: ReadonlyArray<RegExp> = [
  /^apps\/[^/]+\/(?:src|app|server)\//,
  /^packages\/[^/]+\/src\//,
];

const MAX_GENERATED_DETAIL_ROWS = 15;
const MAX_DIFF_BUFFER_BYTES = 32 * 1024 * 1024;

export const classifyDiffPath = (filePath: string): DiffBucketKey => {
  const normalized = filePath.replaceAll('\\', '/');

  if (GENERATED_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'generated';
  }
  if (TEST_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'tests';
  }
  if (SCHEMA_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'schema';
  }
  if (SOURCE_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'source';
  }
  return 'tooling';
};

export const parseGitNumstatZ = (raw: string): Array<DiffFileStat> => {
  if (raw.length === 0) {
    return [];
  }

  const tokens = raw.split('\0');
  const entries: Array<DiffFileStat> = [];
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined || token.length === 0) {
      index += 1;
      continue;
    }

    const firstTab = token.indexOf('\t');
    const secondTab = firstTab === -1 ? -1 : token.indexOf('\t', firstTab + 1);
    if (firstTab === -1 || secondTab === -1) {
      index += 1;
      continue;
    }

    const addedRaw = token.slice(0, firstTab);
    const deletedRaw = token.slice(firstTab + 1, secondTab);
    const pathPart = token.slice(secondTab + 1);

    let path = pathPart;
    if (pathPart.length === 0) {
      // git diff --numstat -z 对重命名输出：<add>\t<del>\t\0<old>\0<new>\0
      const oldPath = tokens[index + 1] ?? '';
      const newPath = tokens[index + 2] ?? '';
      path = newPath.length > 0 ? newPath : oldPath;
      index += 3;
    } else {
      index += 1;
    }

    if (path.length === 0) {
      continue;
    }

    const binary = addedRaw === '-' || deletedRaw === '-';
    const added = binary ? 0 : Number.parseInt(addedRaw, 10) || 0;
    const deleted = binary ? 0 : Number.parseInt(deletedRaw, 10) || 0;
    entries.push({ path, added, deleted, binary });
  }

  return entries;
};

export const summarizeDiffFiles = (files: ReadonlyArray<DiffFileStat>): PrDiffReport => {
  const map = new Map<DiffBucketKey, DiffBucketSummary>(
    BUCKET_META.map(({ key, label }) => [
      key,
      { key, label, files: 0, binaryFiles: 0, added: 0, deleted: 0, net: 0 },
    ]),
  );
  const generatedFiles: Array<DiffFileStat> = [];

  for (const file of files) {
    const key = classifyDiffPath(file.path);
    const bucket = map.get(key);
    if (bucket === undefined) {
      continue;
    }

    bucket.files += 1;
    if (file.binary) {
      bucket.binaryFiles += 1;
    }
    bucket.added += file.added;
    bucket.deleted += file.deleted;
    bucket.net += file.added - file.deleted;

    if (key === 'generated') {
      generatedFiles.push(file);
    }
  }

  const buckets = BUCKET_META.map(({ key }) => {
    const summary = map.get(key);
    if (summary === undefined) {
      throw new Error(`Missing diff bucket: ${key}`);
    }
    return summary;
  });

  const total = { files: 0, binaryFiles: 0, added: 0, deleted: 0, net: 0 };
  const handwritten = { files: 0, added: 0, deleted: 0, net: 0 };

  for (const bucket of buckets) {
    total.files += bucket.files;
    total.binaryFiles += bucket.binaryFiles;
    total.added += bucket.added;
    total.deleted += bucket.deleted;
    total.net += bucket.net;

    if (bucket.key !== 'generated') {
      handwritten.files += bucket.files;
      handwritten.added += bucket.added;
      handwritten.deleted += bucket.deleted;
      handwritten.net += bucket.net;
    }
  }

  generatedFiles.sort((left, right) => right.added + right.deleted - (left.added + left.deleted));

  return { buckets, total, handwritten, generatedFiles };
};

const formatInt = (value: number): string => value.toLocaleString('en-US');

const formatSigned = (value: number): string => {
  if (value > 0) {
    return `+${formatInt(value)}`;
  }
  if (value < 0) {
    return `-${formatInt(Math.abs(value))}`;
  }
  return '0';
};

const formatShare = (changed: number, totalChanged: number): string => {
  if (totalChanged === 0) {
    return '0.0%';
  }
  return `${((changed / totalChanged) * 100).toFixed(1)}%`;
};

const findBucket = (report: PrDiffReport, key: DiffBucketKey): DiffBucketSummary => {
  const bucket = report.buckets.find((item) => item.key === key);
  if (bucket === undefined) {
    throw new Error(`Missing diff bucket: ${key}`);
  }
  return bucket;
};

export const formatPrDiffSummary = (
  report: PrDiffReport,
  meta: { readonly baseSha?: string; readonly headSha?: string } = {},
): string => {
  const totalChanged = report.total.added + report.total.deleted;
  const source = findBucket(report, 'source');
  const schema = findBucket(report, 'schema');
  const tests = findBucket(report, 'tests');
  const generated = findBucket(report, 'generated');

  const lines: Array<string> = [
    STICKY_COMMENT_MARKER,
    '### 📊 PR 变更分桶统计',
    '',
    `> **手写净变化（不含生成物与锁文件）**：\`+${formatInt(report.handwritten.added)} -${formatInt(report.handwritten.deleted)}\`（净 **\`${formatSigned(report.handwritten.net)}\`**）· 业务源码 \`${formatSigned(source.net)}\` · 契约与迁移 \`${formatSigned(schema.net)}\` · 测试 \`${formatSigned(tests.net)}\``,
    '',
    '| 分类 | 文件数 | 新增 | 删除 | 净变化 | 变更占比 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const bucket of report.buckets) {
    const changed = bucket.added + bucket.deleted;
    lines.push(
      `| **${bucket.label}** | ${formatInt(bucket.files)} | +${formatInt(bucket.added)} | -${formatInt(bucket.deleted)} | ${formatSigned(bucket.net)} | ${formatShare(changed, totalChanged)} |`,
    );
  }

  lines.push(
    `| **合计（与 GitHub 头部一致）** | **${formatInt(report.total.files)}** | **+${formatInt(report.total.added)}** | **-${formatInt(report.total.deleted)}** | **${formatSigned(report.total.net)}** | **100%** |`,
  );

  if (report.generatedFiles.length > 0) {
    const shown = report.generatedFiles.slice(0, MAX_GENERATED_DETAIL_ROWS);
    const omittedCount = report.generatedFiles.length - shown.length;
    lines.push(
      '',
      '<details>',
      `<summary>生成物与锁文件明细（Files changed 已默认折叠，共 ${formatInt(generated.files)} 个文件，净 ${formatSigned(generated.net)}）</summary>`,
      '',
      '| 文件 | 新增 | 删除 | 净变化 |',
      '| --- | ---: | ---: | ---: |',
    );

    for (const file of shown) {
      if (file.binary) {
        lines.push(`| \`${file.path}\` | binary | binary | — |`);
      } else {
        lines.push(
          `| \`${file.path}\` | +${formatInt(file.added)} | -${formatInt(file.deleted)} | ${formatSigned(file.added - file.deleted)} |`,
        );
      }
    }

    if (omittedCount > 0) {
      lines.push(`| *其余 ${formatInt(omittedCount)} 个生成文件已省略* | | | |`);
    }
    lines.push('</details>');
  }

  const footerParts: Array<string> = [];
  if (meta.baseSha !== undefined && meta.headSha !== undefined) {
    footerParts.push(
      `基于 \`${meta.baseSha.slice(0, 7)}...${meta.headSha.slice(0, 7)}\` 自动统计并原地更新`,
    );
  } else {
    footerParts.push('自动统计并原地更新');
  }
  if (report.total.binaryFiles > 0) {
    footerParts.push(`含 ${formatInt(report.total.binaryFiles)} 个二进制文件（不计行数）`);
  }

  lines.push('', `<sub>${footerParts.join(' · ')}</sub>`, '');
  return lines.join('\n');
};

interface CliOptions {
  base?: string;
  head?: string;
  output?: string;
}

const parseCliArgs = (argv: ReadonlyArray<string>): CliOptions => {
  const options: CliOptions = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === '--base' && next !== undefined) {
      options.base = next;
      index += 1;
    } else if (arg === '--head' && next !== undefined) {
      options.head = next;
      index += 1;
    } else if (arg === '--output' && next !== undefined) {
      options.output = next;
      index += 1;
    }
  }

  return options;
};

const isDirectExecution = (): boolean =>
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution()) {
  const options = parseCliArgs(process.argv.slice(2));
  const base = options.base ?? process.env.PR_BASE_SHA;
  const head = options.head ?? process.env.PR_HEAD_SHA ?? 'HEAD';

  if (base === undefined || base.trim().length === 0) {
    process.stderr.write('✖ 缺少 --base <sha> 参数或 PR_BASE_SHA 环境变量\n');
    process.exitCode = 1;
  } else {
    const raw = execFileSync('git', ['diff', '--numstat', '-z', `${base}...${head}`], {
      encoding: 'utf8',
      maxBuffer: MAX_DIFF_BUFFER_BYTES,
    });
    const report = summarizeDiffFiles(parseGitNumstatZ(raw));
    const markdown = formatPrDiffSummary(report, { baseSha: base, headSha: head });

    if (options.output !== undefined) {
      writeFileSync(options.output, markdown, 'utf8');
    } else {
      process.stdout.write(markdown);
    }
  }
}
