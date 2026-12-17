import { describe, expect, it, vi } from 'vitest';

import { createUserApiClient } from '~/composables/useUserApi';
import { createUserAuthChannel } from '~/lib/account/auth-channel';

describe('useUserApi & auth-channel', () => {
  it('createUserApiClient 固定发送 credentials: include 与 cache: no-store，并正确拼装 /user/* 路径', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(null), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 7,
            nickname: '花间读者',
            email: 'reader@example.com',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            chapterId: 101,
            chapterTitle: '第 1 话',
            chapterIndex: 1,
            chapterAvailable: true,
            position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
            lastReadAt: '2026-12-17T12:00:00.000Z',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );

    const client = createUserApiClient('https://api.moelian.orb.local', mockFetch);

    const guest = await client.auth.session();
    expect(guest).toBeNull();
    const [sessionUrl, sessionInit] = mockFetch.mock.calls[0] ?? [];
    expect(sessionUrl).toBe('https://api.moelian.orb.local/user/auth/session');
    expect(sessionInit).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });

    const updated = await client.updateProfile({ body: { nickname: '花间读者' } });
    expect(updated.nickname).toBe('花间读者');
    const [patchUrl, patchInit] = mockFetch.mock.calls[1] ?? [];
    expect(patchUrl).toBe('https://api.moelian.orb.local/user/me');
    expect(patchInit).toMatchObject({
      method: 'PATCH',
      credentials: 'include',
      cache: 'no-store',
    });

    await client.history.upsert(
      {
        params: { workId: 10 },
        body: { chapterId: 101, position: { kind: 'manga', pageIndex: 3, totalPages: 20 } },
      },
      { context: { keepalive: true } },
    );
    const [historyUrl, historyInit] = mockFetch.mock.calls[2] ?? [];
    expect(historyUrl).toBe('https://api.moelian.orb.local/user/history/10');
    expect(historyInit).toMatchObject({
      method: 'PUT',
      credentials: 'include',
      cache: 'no-store',
      keepalive: true,
    });
  });

  it('createUserAuthChannel 仅派发合法事件、支持 close 释放并在原生构造失败时静默降级', () => {
    const messageListeners = new Set<(event: MessageEvent<unknown>) => void>();
    const postMessage = vi.fn<(payload: unknown) => void>();
    const closeNative = vi.fn<() => void>();
    const fakeChannel = {
      postMessage,
      close: closeNative,
      addEventListener: (_type: string, listener: (event: MessageEvent<unknown>) => void) => {
        messageListeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: MessageEvent<unknown>) => void) => {
        messageListeners.delete(listener);
      },
    } as unknown as BroadcastChannel;

    const channel = createUserAuthChannel(() => fakeChannel);
    const onChange = vi.fn<() => void>();
    const unsubscribe = channel.subscribe(onChange);

    channel.notify();
    expect(postMessage).toHaveBeenCalledWith({ type: 'session-changed' });

    for (const listener of messageListeners) {
      listener(new MessageEvent('message', { data: { type: 'ignored' } }));
      listener(new MessageEvent('message', { data: { type: 'session-changed' } }));
    }
    expect(onChange).toHaveBeenCalledTimes(1);

    unsubscribe();
    channel.close();
    expect(closeNative).toHaveBeenCalledTimes(1);
    expect(messageListeners.size).toBe(0);

    const brokenChannel = createUserAuthChannel(() => {
      throw new Error('blocked in private mode');
    });
    expect(() => brokenChannel.notify()).not.toThrow();
    expect(() => brokenChannel.subscribe(() => {})()).not.toThrow();
    expect(() => brokenChannel.close()).not.toThrow();
  });
});
