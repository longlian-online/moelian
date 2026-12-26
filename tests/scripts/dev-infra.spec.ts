import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  buildDevDoctorReport,
  formatComposeFailureGuidance,
  formatNoDockerDoctorTip,
  formatNoDockerGuidance,
} from '../../scripts/dev/infra.mts';
import type { DevDoctorReportInput } from '../../scripts/dev/infra.mts';
import { compareToolchainVersion, readExpectedToolchain } from '../../scripts/dev/runtime.mts';

const BASE_DOCTOR_INPUT: DevDoctorReportInput = {
  runtime: {
    containerRuntime: 'orbstack',
    dockerAvailable: true,
    composeAvailable: true,
    orbstackCliAvailable: true,
    orbstackHttpsEnabled: true,
    nodeVersion: 'v26.13.1',
    pnpmVersion: '12.21.0',
  },
  expectedToolchain: {
    nodeVersion: '26.13.1',
    pnpmVersion: '12.21.0',
  },
  platform: 'darwin',
  ports: {
    api: 3001,
    admin: 5173,
    main: 3000,
    db: 55_432,
    redis: 56_379,
  },
  portStatus: {
    api: false,
    admin: false,
    main: false,
    db: true,
    redis: false,
  },
  discoveredEnvs: [],
  storageLabel: '.local/storage',
  storageExists: true,
  apiHost: 'api.moelian.orb.local',
  orbApiDns: true,
  hasLegacyEnvLocal: false,
};

describe('readExpectedToolchain & compareToolchainVersion', () => {
  const tempDirs: Array<string> = [];

  afterEach(async () => {
    const dirs = tempDirs.splice(0);
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('从 .node-version 与 package.json#packageManager 读取期望版本（含 sha512 后缀与前导 v）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moelian-toolchain-'));
    tempDirs.push(dir);

    await Promise.all([
      writeFile(join(dir, '.node-version'), 'v26.13.1\n', 'utf8'),
      writeFile(
        join(dir, 'package.json'),
        JSON.stringify({ packageManager: 'pnpm@12.21.0+sha512.abcdef' }),
        'utf8',
      ),
    ]);

    expect(readExpectedToolchain(dir)).toEqual({
      nodeVersion: '26.13.1',
      pnpmVersion: '12.21.0',
    });
  });

  it('正确区分匹配、不匹配、缺失与未知状态', () => {
    expect(compareToolchainVersion('v26.13.1', '26.13.1')).toBe('match');
    expect(compareToolchainVersion('v24.18.0', '26.13.1')).toBe('mismatch');
    expect(compareToolchainVersion(null, '12.21.0')).toBe('missing');
    expect(compareToolchainVersion('12.21.0', null)).toBe('unknown');
  });
});

describe('buildDevDoctorReport', () => {
  it('工具链版本匹配时输出 matches 确认状态，不匹配或缺失时输出期望版本告警', () => {
    const matched = buildDevDoctorReport(BASE_DOCTOR_INPUT);
    expect(matched.lines.some((line) => line.includes('v26.13.1 (matches .node-version)'))).toBe(
      true,
    );
    expect(matched.lines.some((line) => line.includes('12.21.0 (matches packageManager)'))).toBe(
      true,
    );
    expect(matched.tip).toBeNull();

    const mismatched = buildDevDoctorReport({
      ...BASE_DOCTOR_INPUT,
      runtime: {
        ...BASE_DOCTOR_INPUT.runtime,
        nodeVersion: 'v24.18.0',
        pnpmVersion: '12.20.0',
      },
    });
    expect(
      mismatched.lines.some((line) =>
        line.includes('v24.18.0 (expected 26.13.1 from .node-version)'),
      ),
    ).toBe(true);
    expect(
      mismatched.lines.some((line) =>
        line.includes('12.20.0 (expected 12.21.0 from packageManager)'),
      ),
    ).toBe(true);

    const missingPnpm = buildDevDoctorReport({
      ...BASE_DOCTOR_INPUT,
      runtime: {
        ...BASE_DOCTOR_INPUT.runtime,
        pnpmVersion: null,
      },
    });
    expect(
      missingPnpm.lines.some((line) =>
        line.includes('not found (expected 12.21.0 from packageManager)'),
      ),
    ).toBe(true);
  });

  it('按平台输出 Docker 运行时状态、无 Docker 提示与 Windows 软链告警', () => {
    const linuxDocker = buildDevDoctorReport({
      ...BASE_DOCTOR_INPUT,
      platform: 'linux',
      runtime: {
        ...BASE_DOCTOR_INPUT.runtime,
        containerRuntime: 'docker',
        orbstackCliAvailable: false,
        orbstackHttpsEnabled: false,
      },
    });
    expect(linuxDocker.lines.some((line) => line.includes('Docker (localhost)'))).toBe(true);
    expect(linuxDocker.lines.some((line) => line.includes('localhost fallback'))).toBe(false);

    const winNoDocker = buildDevDoctorReport({
      ...BASE_DOCTOR_INPUT,
      platform: 'win32',
      runtime: {
        ...BASE_DOCTOR_INPUT.runtime,
        containerRuntime: 'none',
        dockerAvailable: false,
        composeAvailable: false,
        orbstackCliAvailable: false,
        orbstackHttpsEnabled: false,
      },
      windowsSymlinkBroken: true,
    });
    expect(winNoDocker.tip).toContain('Docker Desktop');
    expect(winNoDocker.tip).not.toContain('brew install');
    expect(winNoDocker.lines.some((line) => line.includes('CLAUDE.md is not a symlink'))).toBe(
      true,
    );
  });
});

describe('跨平台 Docker 引导与容器故障排查提示', () => {
  it('按 macOS / Linux / Windows 分流容器安装指引', () => {
    const macGuide = formatNoDockerGuidance('darwin');
    expect(macGuide).toContain('OrbStack');
    expect(macGuide).toContain('brew install --cask orbstack');

    const linuxGuide = formatNoDockerGuidance('linux');
    expect(linuxGuide).toContain('Docker Engine');
    expect(linuxGuide).not.toContain('brew install --cask orbstack');

    const winGuide = formatNoDockerGuidance('win32');
    expect(winGuide).toContain('Docker Desktop');
    expect(winGuide).not.toContain('brew install --cask orbstack');
    expect(winGuide).not.toContain('cp .env.sit.example');

    expect(formatNoDockerDoctorTip('darwin')).toContain('brew install --cask orbstack');
    expect(formatNoDockerDoctorTip('linux')).toContain('Docker Engine');
    expect(formatNoDockerDoctorTip('win32')).toContain('Docker Desktop');
  });

  it('容器启动失败提示包含镜像源/代理与免 Docker 远端 API 替代方案', () => {
    const troubleshooting = formatComposeFailureGuidance();
    expect(troubleshooting).toContain('registry mirror');
    expect(troubleshooting).toContain('proxy');
    expect(troubleshooting).toContain('pnpm dev --main -e <name>');
  });
});
