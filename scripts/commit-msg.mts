import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_COMMIT_TYPES = [
  'upd',
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'chore',
  'revert',
] as const;

export const MAX_COMMIT_SUBJECT_LENGTH = 50;

export type CommitMsgFailureReason = 'format' | 'chinese';

export interface CommitMsgValidationResult {
  valid: boolean;
  reason?: CommitMsgFailureReason;
}

const GRAPHEME_SEGMENTER = new Intl.Segmenter('und', { granularity: 'grapheme' });
const LEADING_BOM_RE = /^\uFEFF/;
const LINE_SPLIT_RE = /\r?\n/;
const MERGE_COMMIT_RE = /^Merge/i;
const COMMIT_HEADER_RE =
  /^(?:upd|feat|fix|docs|style|refactor|chore|revert)(?:\([^)\r\n]+\))?: (.+)$/;
const HAN_SCRIPT_RE = /\p{Script=Han}/u;

export const validateCommitMessage = (rawMessage: string): CommitMsgValidationResult => {
  const firstLine = (rawMessage.split(LINE_SPLIT_RE, 1)[0] ?? '').replace(LEADING_BOM_RE, '');

  if (MERGE_COMMIT_RE.test(firstLine)) {
    return { valid: true };
  }

  const match = COMMIT_HEADER_RE.exec(firstLine);
  const subject = match?.[1];
  if (subject === undefined) {
    return { valid: false, reason: 'format' };
  }

  const subjectLength = [...GRAPHEME_SEGMENTER.segment(subject)].length;
  if (subject.trim().length === 0 || subjectLength > MAX_COMMIT_SUBJECT_LENGTH) {
    return { valid: false, reason: 'format' };
  }

  if (!HAN_SCRIPT_RE.test(subject)) {
    return { valid: false, reason: 'chinese' };
  }

  return { valid: true };
};

export const formatCommitMsgError = (reason: CommitMsgFailureReason): string => {
  if (reason === 'chinese') {
    return ['', '✖ commit message 主题必须使用中文', '示例: fix(登录): 修复会话过期处理', ''].join(
      '\n',
    );
  }

  return [
    '',
    '✖ commit message 格式不正确',
    '',
    `格式要求: <type>(<scope>): <中文主题>，主题不超过 ${MAX_COMMIT_SUBJECT_LENGTH} 个字符`,
    `允许的 type: ${ALLOWED_COMMIT_TYPES.join(' ')}`,
    '示例: feat(阅读器): 增加双页阅读模式',
    '',
  ].join('\n');
};

const isDirectExecution = (): boolean =>
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution()) {
  const commitMsgFile = process.argv[2];
  if (commitMsgFile === undefined || commitMsgFile.trim().length === 0) {
    process.stderr.write('✖ 缺少 commit message 文件路径参数\n');
    process.exitCode = 1;
  } else {
    const rawMessage = readFileSync(commitMsgFile, 'utf8');
    const result = validateCommitMessage(rawMessage);
    if (!result.valid && result.reason !== undefined) {
      process.stderr.write(`${formatCommitMsgError(result.reason)}\n`);
      process.exitCode = 1;
    }
  }
}
