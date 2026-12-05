import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AUTH_CHANNEL_NAME,
  createAuthChannel,
  parseAuthChannelMessage,
} from '@/features/auth/auth-channel';
import type { AuthChannelMessage } from '@/features/auth/auth-channel';
import type { AuthAdmin } from '@moelian/contracts/auth';

const MOCK_ADMIN: AuthAdmin = {
  id: 7,
  username: 'editor_a',
  nickname: '主笔',
  avatarUrl: null,
};

const createFakeBroadcastChannelClass = () => {
  const rooms = new Map<string, Set<FakeBroadcastChannel>>();

  class FakeBroadcastChannel extends EventTarget {
    readonly name: string;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onmessageerror: ((event: MessageEvent) => void) | null = null;

    constructor(name: string) {
      super();
      this.name = name;
      const peers = rooms.get(name) ?? new Set<FakeBroadcastChannel>();
      peers.add(this);
      rooms.set(name, peers);
    }

    postMessage(data: unknown): void {
      const peers = rooms.get(this.name);
      if (peers === undefined) {
        return;
      }
      for (const peer of peers) {
        // 刻意也投递给同实例以验证 senderId 本 Tab 去重保护。
        const event = new MessageEvent('message', { data });
        peer.dispatchEvent(event);
      }
    }

    close(): void {
      rooms.get(this.name)?.delete(this);
    }
  }

  return FakeBroadcastChannel;
};

describe('auth-channel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('跨 Tab 收发 session、profile 与 logout 三类消息并忽略本 Tab 回环', () => {
    const FakeChannel = createFakeBroadcastChannelClass();
    vi.stubGlobal('BroadcastChannel', FakeChannel);

    const tabA = createAuthChannel({ channelName: AUTH_CHANNEL_NAME, tabId: 'tab-a' });
    const tabB = createAuthChannel({ channelName: AUTH_CHANNEL_NAME, tabId: 'tab-b' });
    const receivedA: Array<AuthChannelMessage> = [];
    const receivedB: Array<AuthChannelMessage> = [];

    tabA.subscribe((message) => receivedA.push(message));
    tabB.subscribe((message) => receivedB.push(message));

    expect(tabA.supported).toBe(true);
    expect(tabB.supported).toBe(true);

    tabA.postSession('token-fresh', MOCK_ADMIN);
    tabA.postProfile({ ...MOCK_ADMIN, nickname: '新昵称' });
    tabA.postLogout('disabled');

    expect(receivedA).toHaveLength(0);
    expect(receivedB).toHaveLength(3);
    expect(receivedB[0]).toMatchObject({
      type: 'session',
      accessToken: 'token-fresh',
      admin: MOCK_ADMIN,
      senderId: 'tab-a',
    });
    expect(receivedB[1]).toMatchObject({
      type: 'profile',
      admin: { ...MOCK_ADMIN, nickname: '新昵称' },
      senderId: 'tab-a',
    });
    expect(receivedB[2]).toMatchObject({
      type: 'logout',
      reason: 'disabled',
      senderId: 'tab-a',
    });

    tabA.close();
    tabB.close();
  });

  it('静默忽略畸形广播载荷而不抛错', () => {
    const FakeChannel = createFakeBroadcastChannelClass();
    vi.stubGlobal('BroadcastChannel', FakeChannel);

    const rawSender = new FakeChannel(AUTH_CHANNEL_NAME);
    const receiver = createAuthChannel({ channelName: AUTH_CHANNEL_NAME, tabId: 'tab-recv' });
    const received: Array<AuthChannelMessage> = [];
    receiver.subscribe((message) => received.push(message));

    const malformedPayloads: ReadonlyArray<unknown> = [
      null,
      'plain-text',
      { type: 'unknown', senderId: 'x', sentAt: 1 },
      { type: 'session', accessToken: '', admin: MOCK_ADMIN, senderId: 'x', sentAt: 1 },
      { type: 'profile', admin: { id: 'bad-id' }, senderId: 'x', sentAt: 1 },
      { type: 'logout', reason: 'invalid-reason', senderId: 'x', sentAt: 1 },
    ];
    for (const payload of malformedPayloads) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- FakeBroadcastChannel.postMessage 模拟单参数 BroadcastChannel
      rawSender.postMessage(payload);
    }

    expect(received).toHaveLength(0);
    expect(parseAuthChannelMessage({ type: 'logout', reason: 'manual' })).toBeNull();

    rawSender.close();
    receiver.close();
  });

  it('无 BroadcastChannel 环境平滑降级为空操作句柄', () => {
    vi.stubGlobal('BroadcastChannel', undefined);

    const channel = createAuthChannel({ tabId: 'tab-fallback' });
    const listener = vi.fn<(message: AuthChannelMessage) => void>();
    const unsubscribe = channel.subscribe(listener);

    expect(channel.supported).toBe(false);
    expect(() => {
      channel.postSession('token-1', MOCK_ADMIN);
      channel.postProfile(MOCK_ADMIN);
      channel.postLogout('manual');
      unsubscribe();
      channel.close();
    }).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });
});
