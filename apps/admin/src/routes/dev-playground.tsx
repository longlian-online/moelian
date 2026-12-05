import { Button, Card, Chip, Input, Label, TextField } from '@heroui/react';
import { isDefinedError, ORPCError, ResponseError, safe } from '@orpc/client';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { m } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { z } from 'zod';

import {
  clearPlaygroundAuthSession,
  corruptPlaygroundAccessToken,
  orpc,
  orpcClient,
  setPlaygroundAuthSession,
  usePlaygroundAuthStore,
} from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';

interface TrendPoint {
  readonly label: string;
  readonly reads: number;
  readonly uploads: number;
}

const BASE_TREND: ReadonlyArray<TrendPoint> = [
  { label: '周一', reads: 128, uploads: 14 },
  { label: '周二', reads: 164, uploads: 21 },
  { label: '周三', reads: 149, uploads: 18 },
  { label: '周四', reads: 205, uploads: 27 },
  { label: '周五', reads: 238, uploads: 32 },
  { label: '周六', reads: 274, uploads: 29 },
  { label: '周日', reads: 256, uploads: 24 },
];

const SmokeWorkerResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('webp-result'),
    mimeType: z.string(),
    byteLength: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  z.object({
    type: z.literal('docx-result'),
    fileName: z.string(),
    html: z.string(),
    imageCount: z.number(),
    imageTypes: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  z.object({
    type: z.literal('error'),
    message: z.string(),
  }),
]);

type SmokeWorkerResponse = z.infer<typeof SmokeWorkerResponseSchema>;

const DualTabProbeMessageSchema = z.object({
  type: z.literal('trigger-concurrent-401'),
  runId: z.string().min(1),
  senderId: z.string().min(1),
});

interface AuthLogEntry {
  readonly id: number;
  readonly text: string;
}

const DUAL_TAB_PROBE_CHANNEL = 'moelian:playground-probe';
const TAB_INSTANCE_ID = Math.random().toString(36).slice(2, 10);

const readAccentToken = (): string => {
  if (typeof document === 'undefined') {
    return '未读取到 --accent';
  }
  const computed = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return computed || '未读取到 --accent';
};

const getErrorHttpStatus = (error: Error): number | undefined =>
  error.cause instanceof ResponseError ? error.cause.response.status : undefined;

const formatErrorSummary = (error: unknown): string => {
  if (error instanceof ORPCError) {
    const status = getErrorHttpStatus(error);
    return `ORPCError(defined=${String(error.defined)}) | code=${error.code} | status=${status ?? 'n/a'} | message=${error.message}`;
  }
  if (error instanceof Error) {
    return `Error | ${error.name}: ${error.message}`;
  }
  return '未知异常';
};

const formatWorkerError = (error: unknown): string =>
  `失败 | ${error instanceof Error ? error.message : '未知错误'}`;

const formatWebpResponse = (response: SmokeWorkerResponse): string => {
  if (response.type === 'webp-result') {
    return `通过 | ${response.mimeType} | ${response.width}×${response.height} | ${response.byteLength} bytes`;
  }
  if (response.type === 'error') {
    return `失败 | ${response.message}`;
  }
  return '失败 | 收到非预期消息类型';
};

const formatDocxResponse = (response: SmokeWorkerResponse): string => {
  if (response.type === 'docx-result') {
    const typesText = response.imageTypes.join(', ') || '无';
    const preview = response.html.slice(0, 140);
    return `通过 | ${response.fileName} | 插图 ${response.imageCount} 张（${typesText}）| HTML ${response.html.length} 字符 | 片段：${preview}`;
  }
  if (response.type === 'error') {
    return `失败 | ${response.message}`;
  }
  return '失败 | 收到非预期消息类型';
};

const runSmokeWorker = (
  payload: Record<string, unknown>,
  transfer: Array<Transferable> = [],
): Promise<SmokeWorkerResponse> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/smoke-verify.worker.ts', import.meta.url), {
      type: 'module',
    });

    const teardown = () => {
      worker.terminate();
    };

    worker.addEventListener('message', (event: MessageEvent<unknown>) => {
      const parsed = SmokeWorkerResponseSchema.safeParse(event.data);
      teardown();
      if (!parsed.success) {
        reject(new Error('Worker 返回了无法识别的消息结构'));
        return;
      }
      resolve(parsed.data);
    });

    worker.addEventListener('error', (event: ErrorEvent) => {
      teardown();
      reject(new Error(event.message || 'Worker 运行失败'));
    });

    worker.postMessage(payload, transfer);
  });

const DevPlaygroundPage = () => {
  const [pulseCount, setPulseCount] = useState(0);
  const [accentToken, setAccentToken] = useState(readAccentToken);
  const [sampleInput, setSampleInput] = useState('暖玫瑰棕 oklch 探针');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authLog, setAuthLog] = useState<Array<AuthLogEntry>>([]);
  const [authBusy, setAuthBusy] = useState(false);
  const logSeqRef = useRef(0);

  const [webpSummary, setWebpSummary] = useState<string>('尚未运行');
  const [docxSummary, setDocxSummary] = useState<string>('尚未上传 .docx 文件');
  const [workerBusy, setWorkerBusy] = useState(false);

  const authState = usePlaygroundAuthStore();

  const appendAuthLog = useCallback((entry: string) => {
    const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    logSeqRef.current += 1;
    const nextEntry: AuthLogEntry = {
      id: logSeqRef.current,
      text: `[${stamp}] ${entry}`,
    };
    setAuthLog((prev) => [nextEntry, ...prev].slice(0, 12));
  }, []);

  const loginMutation = useMutation(orpc.auth.login.mutationOptions());

  const runCorruptAndMeProbe = useCallback(
    async (label: string, concurrency: number) => {
      setAuthBusy(true);
      try {
        corruptPlaygroundAccessToken(`expired.probe.${Date.now()}`);
        const tasks = Array.from({ length: concurrency }, () => orpcClient.auth.me());
        const results = await Promise.all(tasks);
        const names = results.map((item) => item.username).join(', ');
        appendAuthLog(`${label}（${concurrency} 路并发）全部 200：${names}`);
      } catch (error: unknown) {
        appendAuthLog(`${label} 失败：${formatErrorSummary(error)}`);
      }
      setAuthBusy(false);
    },
    [appendAuthLog],
  );

  useEffect(() => {
    if (typeof BroadcastChannel !== 'function') {
      return undefined;
    }
    const channel = new BroadcastChannel(DUAL_TAB_PROBE_CHANNEL);
    const onMessage = (event: MessageEvent<unknown>) => {
      const parsed = DualTabProbeMessageSchema.safeParse(event.data);
      if (!parsed.success || parsed.data.senderId === TAB_INSTANCE_ID) {
        return;
      }
      void runCorruptAndMeProbe(`双Tab协同-${parsed.data.runId}`, 1);
    };
    channel.addEventListener('message', onMessage);
    return () => {
      channel.removeEventListener('message', onMessage);
      channel.close();
    };
  }, [runCorruptAndMeProbe]);

  const handleLogin = async () => {
    setAuthBusy(true);
    try {
      const data = await loginMutation.mutateAsync({
        body: { username: username.trim(), password },
      });
      setPlaygroundAuthSession(data.accessToken, data.user, { broadcast: true });
      appendAuthLog(`登录成功：${data.user.username}（已写入内存 Store 并广播）`);
    } catch (error: unknown) {
      appendAuthLog(`登录异常：${formatErrorSummary(error)}`);
    }
    setAuthBusy(false);
  };

  const handleInvalidCredentialsProbe = async () => {
    setAuthBusy(true);
    const { error } = await safe(
      orpcClient.auth.login({
        body: {
          username: username.trim() || 'probe_admin',
          password: 'invalid-password-probe-000',
        },
      }),
    );
    if (error === null) {
      appendAuthLog('意外成功：请使用错误密码触发 INVALID_CREDENTIALS');
    } else if (isDefinedError(error)) {
      const matched = error.code === 'INVALID_CREDENTIALS';
      const status = getErrorHttpStatus(error);
      appendAuthLog(
        `错误窄化验证：isDefinedError=true | code=${error.code} | matched=${String(matched)} | status=${status ?? 'n/a'} | message=${error.message}`,
      );
    } else {
      appendAuthLog(`错误窄化验证：isDefinedError=false | ${formatErrorSummary(error)}`);
    }
    setAuthBusy(false);
  };

  const handleFetchMe = async () => {
    setAuthBusy(true);
    try {
      const me = await queryClient.query(orpc.auth.me.queryOptions());
      appendAuthLog(`auth.me 200：${me.username}（${me.nickname}）`);
    } catch (error: unknown) {
      appendAuthLog(`auth.me 异常：${formatErrorSummary(error)}`);
    }
    setAuthBusy(false);
  };

  const handleDualTabConcurrent401 = () => {
    const runId = String(Date.now()).slice(-4);
    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel(DUAL_TAB_PROBE_CHANNEL);
      const payload = {
        type: 'trigger-concurrent-401',
        runId,
        senderId: TAB_INSTANCE_ID,
      };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage 仅接受单参数且天然同源
      channel.postMessage(payload);
      channel.close();
    }
    void runCorruptAndMeProbe(`双Tab主控-${runId}`, 1);
  };

  const handleLogout = async () => {
    setAuthBusy(true);
    try {
      await orpcClient.auth.logout();
      clearPlaygroundAuthSession({ broadcast: true });
      queryClient.clear();
      appendAuthLog('已退出登录并清空内存令牌与 Query 缓存');
    } catch (error: unknown) {
      clearPlaygroundAuthSession({ broadcast: true });
      appendAuthLog(`退出异常（本地已清态）：${formatErrorSummary(error)}`);
    }
    setAuthBusy(false);
  };

  const handleWebpProbe = async () => {
    setWorkerBusy(true);
    try {
      const response = await runSmokeWorker({ type: 'webp-probe' });
      setWebpSummary(formatWebpResponse(response));
    } catch (error: unknown) {
      setWebpSummary(formatWorkerError(error));
    }
    setWorkerBusy(false);
  };

  const handleDocxUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (file === undefined) {
      return;
    }
    setWorkerBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const response = await runSmokeWorker({ type: 'docx-probe', fileName: file.name, buffer }, [
        buffer,
      ]);
      setDocxSummary(formatDocxResponse(response));
    } catch (error: unknown) {
      setDocxSummary(formatWorkerError(error));
    }
    setWorkerBusy(false);
    input.value = '';
  };

  const chartData = BASE_TREND.map((item) => ({
    label: item.label,
    reads: item.reads + pulseCount * 12,
    uploads: item.uploads,
  }));

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 p-6 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold text-foreground">Slice 0 门禁 1 底座实测控制台</h1>
          <p className="text-sm text-muted">
            验证 Vite 8、React Compiler、Recharts v3、HeroUI v3、oRPC 单飞续期与 Web Worker。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Chip color="accent" variant="soft">
            Vite 8 + React 19
          </Chip>
          <Chip color="success" variant="soft">
            门禁 1 探针
          </Chip>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <Card.Header>
            <Card.Title>实测 1：React Compiler + Recharts v3 + LazyMotion</Card.Title>
            <Card.Description>
              验证构建期编译器生效、HMR 状态保留、图表响应式与 strict 模式轻量动效。
            </Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Button onPress={() => setPulseCount((count) => count + 1)}>
                  触发交互与动效（+1）
                </Button>
                <m.div
                  animate={{ scale: 1 + (pulseCount % 2) * 0.06 }}
                  className="rounded-lg bg-accent-soft px-3 py-1.5 text-sm font-medium text-accent-soft-foreground tabular-nums"
                  transition={{ duration: 0.2 }}
                >
                  计数：{pulseCount}
                </m.div>
              </div>
            </div>
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer height="100%" width="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--separator)" />
                  <XAxis dataKey="label" stroke="var(--muted)" />
                  <YAxis stroke="var(--muted)" />
                  <Tooltip />
                  <Area
                    dataKey="reads"
                    fill="var(--chart-1)"
                    fillOpacity={0.22}
                    name="阅读量"
                    stroke="var(--chart-1)"
                    type="monotone"
                  />
                  <Area
                    dataKey="uploads"
                    fill="var(--chart-2)"
                    fillOpacity={0.2}
                    name="上传章数"
                    stroke="var(--chart-2)"
                    type="monotone"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <Card.Title>实测 2：HeroUI v3（无 Provider）+ Tailwind v4 + oklch</Card.Title>
            <Card.Description>
              核查无 Provider 组件样式与 theme.css 暖调 --accent 计算样式生效情况。
            </Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary p-3 text-sm">
              <div>
                <span className="text-muted">documentElement --accent：</span>
                <code className="font-mono text-foreground" data-testid="computed-accent">
                  {accentToken}
                </code>
              </div>
              <Button size="sm" variant="ghost" onPress={() => setAccentToken(readAccentToken())}>
                重新读取
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary">Primary 暖调</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="outline">Outline</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Chip color="accent" variant="primary">
                Accent Primary
              </Chip>
              <Chip color="success" variant="soft">
                Success Soft
              </Chip>
              <Chip color="warning" variant="soft">
                Warning Soft
              </Chip>
              <Chip color="danger" variant="soft">
                Danger Soft
              </Chip>
            </div>
            <TextField name="style-probe">
              <Label>HeroUI v3 Input 样式探针</Label>
              <Input
                fullWidth
                placeholder="验证焦点环与输入样式"
                value={sampleInput}
                variant="secondary"
                onChange={(event) => setSampleInput(event.target.value)}
              />
            </TextField>
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <Card.Title>实测 3：@orpc/tanstack-query + /api 代理跨 Tab 单飞续期</Card.Title>
            <Card.Description>
              实连本地 apps/api，验证 Cookie Path 重写、isDefinedError 与双 Tab 并发 401 零重放。
            </Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField name="admin-username">
                <Label>本地测试管理员账号</Label>
                <Input
                  autoComplete="username"
                  fullWidth
                  placeholder="username"
                  value={username}
                  variant="secondary"
                  onChange={(event) => setUsername(event.target.value)}
                />
              </TextField>
              <TextField name="admin-password" type="password">
                <Label>密码</Label>
                <Input
                  autoComplete="current-password"
                  fullWidth
                  placeholder="password"
                  type="password"
                  value={password}
                  variant="secondary"
                  onChange={(event) => setPassword(event.target.value)}
                />
              </TextField>
            </div>

            <div className="rounded-xl border border-border bg-surface-secondary p-3 text-xs tabular-nums">
              <p>
                当前会话：
                {authState.user ? `${authState.user.username} (#${authState.user.id})` : '未登录'}
                {' · '}版本 v{authState.version} · 来源 {authState.lastSyncSource}
              </p>
              <p className="mt-1 text-muted">
                内存 Token：
                {authState.accessToken !== null
                  ? `${authState.accessToken.slice(0, 18)}…（len=${authState.accessToken.length}）`
                  : 'null'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button isDisabled={authBusy} onPress={() => void handleLogin()}>
                登录
              </Button>
              <Button
                isDisabled={authBusy}
                variant="outline"
                onPress={() => void handleInvalidCredentialsProbe()}
              >
                错误密码探针
              </Button>
              <Button
                isDisabled={authBusy}
                variant="secondary"
                onPress={() => void handleFetchMe()}
              >
                单次 auth.me
              </Button>
              <Button
                isDisabled={authBusy}
                variant="secondary"
                onPress={() => void runCorruptAndMeProbe('单Tab三路并发', 3)}
              >
                置坏 Token + 3 路并发
              </Button>
              <Button
                isDisabled={authBusy}
                variant="outline"
                onPress={() => {
                  corruptPlaygroundAccessToken('expired.manual.placeholder');
                  appendAuthLog('已仅置坏当前标签页内存 Token（未广播）');
                }}
              >
                仅置坏本地 Token
              </Button>
              <Button
                isDisabled={authBusy}
                variant="secondary"
                onPress={handleDualTabConcurrent401}
              >
                双 Tab 同步并发 401
              </Button>
              <Button
                isDisabled={authBusy}
                variant="danger-soft"
                onPress={() => void handleLogout()}
              >
                退出登录
              </Button>
            </div>

            <div
              className="max-h-40 overflow-y-auto rounded-xl border border-border bg-surface-secondary p-3 font-mono text-xs"
              data-testid="auth-probe-log"
            >
              {authLog.length === 0 ? (
                <p className="text-muted">尚无联调日志。</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {authLog.map((entry) => (
                    <li key={entry.id}>{entry.text}</li>
                  ))}
                </ul>
              )}
            </div>
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <Card.Title>实测 4：Vite 8 Web Worker + OffscreenCanvas / mammoth</Card.Title>
            <Card.Description>
              验证开发态与生产预览态下 ES Module Worker 转 WebP 与解析含插图 DOCX。
            </Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button isDisabled={workerBusy} onPress={() => void handleWebpProbe()}>
                运行 WebP 转码探针（64×64）
              </Button>
            </div>
            <div
              className="rounded-xl border border-border bg-surface-secondary p-3 font-mono text-xs"
              data-testid="webp-probe-result"
            >
              {webpSummary}
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-foreground" htmlFor="docx-probe-input">
                上传含插图 .docx 文件执行 mammoth 探针
              </label>
              <input
                accept=".docx"
                className="block w-full text-sm text-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-accent-foreground"
                disabled={workerBusy}
                id="docx-probe-input"
                type="file"
                onChange={(event) => void handleDocxUpload(event)}
              />
            </div>
            <div
              className="rounded-xl border border-border bg-surface-secondary p-3 font-mono text-xs break-all"
              data-testid="docx-probe-result"
            >
              {docxSummary}
            </div>
          </Card.Content>
        </Card>
      </div>
    </main>
  );
};

export const Route = createFileRoute('/dev-playground')({
  component: DevPlaygroundPage,
});
