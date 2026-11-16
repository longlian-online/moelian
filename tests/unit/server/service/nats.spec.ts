import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Consumer, ConsumerCallbackFn, JsMsg } from '@nats-io/jetstream';
import { NatsConsumer } from '~/server/service/consumer/nats';
import logger from '~/server/lib/winston';
import { createDeadMessage } from '~/server/repository/dead_message';

vi.mock('~/server/lib/winston', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('~/server/service/work', () => ({
	createWorkFormConsumer: vi.fn(), deleteWorkFromConsumer: vi.fn(), updateWorkFormConsumer: vi.fn(),
}));
vi.mock('~/server/service/chapter', () => ({
	createChapterFormConsumer: vi.fn(), deleteChapterFromConsumer: vi.fn(), updateChapterFormConsumer: vi.fn(),
}));
vi.mock('~/server/repository/dead_message', () => ({ createDeadMessage: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

async function subscribe(handler: (data: unknown) => Promise<void>) {
	const consume = vi.fn<Consumer['consume']>();
	// 仅使用订阅入口，不建立实际的 NATS 连接。
	await new NatsConsumer().consume({ consume } as unknown as Consumer, handler);
	return consume.mock.calls[0][0].callback;
}

function message(deliveryCount: number) {
	return {
		data: Buffer.from('{"title":"private-payload"}'),
		subject: 'chapter.create', seq: 42,
		info: { deliveryCount, stream: 'content' },
		ack: vi.fn(), nak: vi.fn(),
	} as unknown as JsMsg;
}

async function deliver(callback: ConsumerCallbackFn, msg: JsMsg) {
	callback(msg);
	await vi.waitFor(() => expect(vi.mocked(msg.ack).mock.calls.length + vi.mocked(msg.nak).mock.calls.length).toBe(1));
}

describe('NATS 消费日志', () => {
	it('失败重试记录 warn 和原始异常堆栈，并保留重试延迟', async () => {
		const error = new Error('处理失败');
		const callback = await subscribe(vi.fn().mockRejectedValue(error));
		const msg = message(2);
		await deliver(callback, msg);
		expect(logger.warn).toHaveBeenCalledWith('NATS 消息处理失败，将重试', expect.objectContaining({
			event: 'messaging.retry', subject: 'chapter.create', stream: 'content',
			message_sequence: 42, delivery_count: 2, error,
		}));
		expect(msg.nak).toHaveBeenCalledWith(5000);
		expect(msg.ack).not.toHaveBeenCalled();
		expect(logger.error).not.toHaveBeenCalled();
		expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('private-payload');
	});

	it('重试耗尽记录 error 和消息标识，不再执行处理器', async () => {
		const handler = vi.fn();
		const callback = await subscribe(handler);
		const msg = message(4);
		await deliver(callback, msg);
		expect(handler).not.toHaveBeenCalled();
		expect(createDeadMessage).toHaveBeenCalledTimes(1);
		expect(logger.error).toHaveBeenCalledWith('NATS 消息超过重试次数', expect.objectContaining({
			event: 'messaging.dead_letter', message_sequence: 42, delivery_count: 4,
		}));
		expect(msg.ack).toHaveBeenCalledOnce();
		expect(msg.nak).not.toHaveBeenCalled();
		expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('private-payload');
	});

	it('成功仍然确认消息，不产生失败日志', async () => {
		const callback = await subscribe(vi.fn().mockResolvedValue(undefined));
		const msg = message(1);
		await deliver(callback, msg);
		expect(msg.ack).toHaveBeenCalledOnce();
		expect(msg.nak).not.toHaveBeenCalled();
		expect(logger.warn).not.toHaveBeenCalled();
		expect(logger.error).not.toHaveBeenCalled();
	});
});
