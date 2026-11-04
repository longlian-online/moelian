import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vitest';
import { createServer } from 'node:http';
import { createApp, toNodeListener } from 'h3';
import handler from '~/server/api/health.get';
import { useDB } from '~/server/utils/db';

vi.mock('~/server/utils/db', () => ({ useDB: vi.fn() }));

describe('deployment health endpoint', () => {
	const query = vi.fn();
	const server = createServer(
		toNodeListener(createApp().use('/api/health', handler)),
	);
	let baseUrl: string;

	beforeAll(async () => {
		await new Promise<void>((resolve) =>
			server.listen(0, '127.0.0.1', resolve),
		);
		const address = server.address();
		if (!address || typeof address === 'string')
			throw new Error('Expected TCP address');
		baseUrl = `http://127.0.0.1:${address.port}`;
	});
	beforeEach(() => {
		query.mockReset();
		vi.mocked(useDB).mockReturnValue({
			$queryRaw: query,
		} as unknown as ReturnType<typeof useDB>);
	});
	afterAll(async () => {
		await new Promise<void>((resolve, reject) =>
			server.close((error) => (error ? reject(error) : resolve())),
		);
	});

	test('returns a non-cacheable success when the database responds', async () => {
		query.mockResolvedValue([{ '?column?': 1 }]);
		const response = await fetch(`${baseUrl}/api/health`);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ status: 'ok' });
	});

	test('returns 503 without exposing connection errors', async () => {
		query.mockRejectedValue(
			new Error('postgresql://private-user:private-password@database'),
		);
		const response = await fetch(`${baseUrl}/api/health`);
		expect(response.status).toBe(503);
		const body = await response.text();
		expect(body).toContain('Database unavailable');
		expect(body).not.toContain('private-password');
	});
});
