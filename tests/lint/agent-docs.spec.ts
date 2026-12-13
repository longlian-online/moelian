import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { dirname, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DOCS_DIR = resolve(REPO_ROOT, 'docs');
const AGENT_DOCS_DIR = resolve(DOCS_DIR, 'agents');
const SKILLS_DIR = resolve(REPO_ROOT, '.agents/skills');
const ROOT_AGENTS_PATH = resolve(REPO_ROOT, 'AGENTS.md');
const ROOT_CLAUDE_PATH = resolve(REPO_ROOT, 'CLAUDE.md');

const MAX_ROOT_BREADCRUMB_LINES = 40;
const ALLOWED_ROOT_MD_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md']);
const ALLOWED_DOCS_DIRECTORIES = new Set(['adr', 'agents', 'engineering', 'product']);
const KEBAB_MD_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const H2_HEADING_RE = /^## ([^\n]+)$/gm;
const FENCED_BLOCK_RE = /^```[\s\S]+?^```/gm;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const TRAILING_NEWLINE_RE = /\n$/;
const MARKDOWN_LINK_RE = /!?\[[^\]\n]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const EXTERNAL_URL_RE = /^(?:https?:|mailto:|#)/i;
const NOTES_REF_RE = /(?:^|[\s(`"'/])_notes\//;

const toPosixRel = (targetPath: string): string =>
  relative(REPO_ROOT, targetPath).split('\\').join(posix.sep);

const walkMarkdownFiles = (dir: string): Array<string> => {
  if (!existsSync(dir)) return [];
  const files: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }
  return files.toSorted();
};

const stripCodeRegions = (content: string): string =>
  content.replace(FENCED_BLOCK_RE, '').replace(INLINE_CODE_RE, '');

const extractLocalLinks = (content: string): Array<string> => {
  const cleaned = stripCodeRegions(content);
  const targets: Array<string> = [];
  for (const match of cleaned.matchAll(MARKDOWN_LINK_RE)) {
    const rawTarget = match[1];
    if (!rawTarget || EXTERNAL_URL_RE.test(rawTarget)) continue;
    const pathOnly = rawTarget.split('#')[0] ?? '';
    if (pathOnly.length > 0) {
      targets.push(pathOnly);
    }
  }
  return targets;
};

describe('agent docs 体系门禁', () => {
  it('根目录仅保留约定的 Markdown 文件且 CLAUDE.md 为指向 AGENTS.md 的软链', () => {
    const rootMdFiles = readdirSync(REPO_ROOT, { withFileTypes: true })
      .filter((entry) => entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .toSorted();

    expect(rootMdFiles).toEqual([...ALLOWED_ROOT_MD_FILES].toSorted());

    const claudeStat = lstatSync(ROOT_CLAUDE_PATH);
    expect(claudeStat.isSymbolicLink()).toBe(true);
    expect(readlinkSync(ROOT_CLAUDE_PATH)).toBe('AGENTS.md');
  });

  it('工作区子目录下不散落独立的 AGENTS.md 或 CLAUDE.md', () => {
    const violations: Array<string> = [];
    for (const group of ['apps', 'packages']) {
      const groupDir = resolve(REPO_ROOT, group);
      for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const forbidden of ['AGENTS.md', 'CLAUDE.md']) {
          const candidate = resolve(groupDir, entry.name, forbidden);
          if (existsSync(candidate)) {
            violations.push(toPosixRel(candidate));
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('根 AGENTS.md 严守 <= 40 行纯面包屑且完整覆盖 docs/agents/ 全量文档', () => {
    const content = readFileSync(ROOT_AGENTS_PATH, 'utf8');
    const lines = content.replace(TRAILING_NEWLINE_RE, '').split('\n');

    expect(lines.length).toBeLessThanOrEqual(MAX_ROOT_BREADCRUMB_LINES);
    expect(content).not.toContain('```');

    const h2Headings = Array.from(content.matchAll(H2_HEADING_RE), (match) => match[1]?.trim());
    expect(h2Headings).toEqual(['Agent Docs']);

    const routedTargets = new Set(
      extractLocalLinks(content).map((target) => toPosixRel(resolve(REPO_ROOT, target))),
    );
    const agentDocs = walkMarkdownFiles(AGENT_DOCS_DIR).map((filePath) => toPosixRel(filePath));
    const missingRoutes = agentDocs.filter((docPath) => !routedTargets.has(docPath));

    expect(agentDocs.length).toBeGreaterThan(0);
    expect(missingRoutes).toEqual([]);
  });

  it('docs/ 目录分层合法且全部文件符合小写 kebab-case.md 命名', () => {
    const topEntries = readdirSync(DOCS_DIR, { withFileTypes: true });
    const invalidTopEntries: Array<string> = [];

    for (const entry of topEntries) {
      if (entry.isDirectory()) {
        if (!ALLOWED_DOCS_DIRECTORIES.has(entry.name)) {
          invalidTopEntries.push(`docs/${entry.name}/`);
        }
      } else {
        invalidTopEntries.push(`docs/${entry.name}`);
      }
    }
    expect(invalidTopEntries).toEqual([]);

    const invalidNames = walkMarkdownFiles(DOCS_DIR)
      .map((filePath) => toPosixRel(filePath))
      .filter((relPath) => {
        const baseName = posix.basename(relPath);
        return !KEBAB_MD_RE.test(baseName);
      });
    expect(invalidNames).toEqual([]);
  });

  it('全部入库文档与项目 Skill 零死链且不引用本地 _notes/', () => {
    const markdownFiles = [
      ROOT_AGENTS_PATH,
      resolve(REPO_ROOT, 'README.md'),
      resolve(REPO_ROOT, 'CONTRIBUTING.md'),
      ...walkMarkdownFiles(DOCS_DIR),
      ...walkMarkdownFiles(SKILLS_DIR),
    ];

    const brokenLinks: Array<string> = [];
    const notesLeaks: Array<string> = [];

    for (const filePath of markdownFiles) {
      const content = readFileSync(filePath, 'utf8');
      const relSource = toPosixRel(filePath);
      const sourceDir = dirname(filePath);

      for (const linkTarget of extractLocalLinks(content)) {
        const resolved = resolve(sourceDir, linkTarget);
        const relTarget = toPosixRel(resolved);
        if (relTarget.startsWith('..') || !existsSync(resolved)) {
          brokenLinks.push(`${relSource} -> ${linkTarget}`);
        }
        if (relTarget === '_notes' || relTarget.startsWith('_notes/')) {
          notesLeaks.push(`${relSource} -> ${linkTarget}`);
        }
      }

      if (relSource !== 'docs/agents/docs.md' && NOTES_REF_RE.test(content)) {
        notesLeaks.push(`${relSource} (正文提及 _notes/)`);
      }
    }

    expect(brokenLinks).toEqual([]);
    expect(notesLeaks).toEqual([]);
  });
});
