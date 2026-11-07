// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createApp, h, reactive } from 'vue';
import { digestBlob } from '~/utils/upload/import';
import { uploadWithProgress } from '~/utils/upload/transfer';
vi.mock('~/utils/upload/transfer', () => ({ uploadWithProgress: vi.fn() }));
import { useChapterImport } from '~/composables/useChapterImport';
import type { WorkerResponse } from '~/shared/types/upload-worker';
const workers: TestWorker[] = [];
class TestWorker {
	onmessage: ((event: { data: WorkerResponse }) => void) | null = null;
	onerror: (() => void) | null = null;
	terminated = false;
	constructor() {
		workers.push(this);
	}
	postMessage(message: { sources: unknown[] }) {
		structuredClone(message.sources);
	}
	terminate() {
		this.terminated = true;
	}
	emit(data: WorkerResponse) {
		this.onmessage?.({ data });
	}
}
const mounts: Array<ReturnType<typeof createApp>> = [];
function setup(target?: { id: number; title: string }) {
	localStorage.clear();
	workers.length = 0;
	vi.stubGlobal('Worker', TestWorker);
	let importer: ReturnType<typeof useChapterImport>;
	const app = createApp({
		setup() {
			importer = useChapterImport(1, 'Manga', target);
			return () => h('div');
		},
	});
	app.mount(document.createElement('div'));
	mounts.push(app);
	return importer!;
}
afterEach(() => {
	mounts.splice(0).forEach((a) => a.unmount());
	vi.unstubAllGlobals();
});
it('取消后旧Worker晚到的完成消息不能终止新处理任务', async () => {
	const importer = setup();
	const sources = [{ name: '1.png', file: new File(['a'], '1.png') }];
	const first = importer.prepare(sources);
	workers[0].emit({ type: 'done' });
	importer.cancel();
	const second = importer.prepare(sources);
	await Promise.resolve();
	await Promise.resolve();
	expect(workers[1].terminated).toBe(false);
	expect(importer.busy.value).toBe(true);
	workers[1].emit({ type: 'done' });
	await Promise.all([first, second]);
});
it('签名过期重试会查询新地址，不持续使用过期签名', async () => {
	const importer = setup();
	const blob = new Blob(['a'], { type: 'image/webp' });
	importer.prepared.value = true;
	importer.chapters.value = [
		{
			clientId: 'c',
			title: '一',
			sourceName: '',
			sourceHash: '',
			files: [{ sourceName: '1.png', sourceHash: 'hash', hash: 'hash', blob }],
		},
	];
	let reads = 0;
	const api = vi.fn(async (path: string) => {
		if (path === '/api/admin/upload-batches')
			return { code: 0, data: { id: 'batch' } };
		if (path.endsWith('/complete')) return { code: 0, data: { chapterId: 1 } };
		reads++;
		return {
			code: 0,
			data: {
				id: 'batch',
				status: 'Pending',
				chapters: [
					{
						clientId: 'c',
						title: '一',
						chapterId: null,
						files: [
							{
								name: '000001.webp',
								size: 1,
								uploaded: false,
								url:
									reads === 1 ? 'https://cos.test/old' : 'https://cos.test/new',
							},
						],
					},
				],
			},
		};
	});
	vi.stubGlobal('$fetch', api);
	const uploaded: string[] = [];
	vi.mocked(uploadWithProgress).mockImplementation(
		async (url, _blob, _signal, onProgress) => {
			uploaded.push(url);
			onProgress(50);
			if (!url.endsWith('/new')) throw new Error('签名过期');
		},
	);
	await importer.upload();
	expect(importer.chapters.value[0].completed).toBe(true);
	expect(uploaded).toEqual(['https://cos.test/old', 'https://cos.test/new']);
});

it('从Vue响应式选择列表传给Worker时只发送可克隆的普通对象', async () => {
	const importer = setup();
	const sources = reactive([{ name: '1.png', file: new File(['a'], '1.png') }]);
	const pending = importer.prepare(sources).catch((error) => error);
	workers[0].emit({ type: 'done' });
	expect(await pending).toBeUndefined();
});

it('恢复小说时允许重新选择已从预览移除的原文档', async () => {
	localStorage.clear();
	workers.length = 0;
	vi.stubGlobal('Worker', TestWorker);
	const indexBlob = new Blob(
		[JSON.stringify([{ type: 'text', content: 'A' }])],
		{ type: 'application/json' },
	);
	const indexHash = await digestBlob(indexBlob);
	localStorage.setItem(
		'moelian:chapter-import:2:Novel',
		JSON.stringify({
			requestId: 'r',
			batchId: 'b',
			contentType: 'Novel',
			chapters: [
				{
					clientId: 'saved',
					title: 'A',
					sourceName: 'A.docx',
					sourceHash: 'hash-a',
					files: [
						{
							name: 'index.json',
							size: indexBlob.size,
							hash: indexHash,
							sourceName: 'index.json',
							sourceHash: 'hash-a',
						},
					],
				},
			],
		}),
	);
	let importer: ReturnType<typeof useChapterImport>;
	const app = createApp({
		setup() {
			importer = useChapterImport(2, 'Novel');
			return () => h('div');
		},
	});
	app.mount(document.createElement('div'));
	mounts.push(app);
	const pending = importer!.prepare([
		{ name: 'A.docx', file: new File(['a'], 'A.docx') },
		{ name: 'B.docx', file: new File(['b'], 'B.docx') },
	]);
	workers[0].emit({
		type: 'novel-item',
		sourceName: 'A.docx',
		sourceHash: 'hash-a',
		html: '<p>A</p>',
		images: [],
	});
	workers[0].emit({
		type: 'novel-item',
		sourceName: 'B.docx',
		sourceHash: 'hash-b',
		html: '<p>B</p>',
		images: [],
	});
	workers[0].emit({ type: 'done' });
	await pending;
	expect(importer!.error.value).toBe('');
	expect(importer!.prepared.value).toBe(true);
	expect(importer!.chapters.value.map((c) => c.title)).toEqual(['A']);
});

it('替换入口提交原章节ID，而不是创建重名新章节', async () => {
	const importer = setup({ id: 42, title: '原章节' });
	importer.prepared.value = true;
	importer.chapters.value = [
		{
			clientId: 'c',
			title: '原章节',
			sourceName: '',
			sourceHash: '',
			files: [
				{
					sourceName: '1.png',
					sourceHash: 'h',
					hash: 'h',
					blob: new Blob(['a'], { type: 'image/webp' }),
				},
			],
		},
	];
	const api = vi.fn(
		async (
			path: string,
			options?: { body?: { chapters: Array<{ chapterId?: number }> } },
		) =>
			path === '/api/admin/upload-batches'
				? { code: 0, data: { id: 'batch' } }
				: {
						code: 0,
						data: {
							id: 'batch',
							status: 'Completed',
							chapters: [
								{
									clientId: 'c',
									title: '原章节',
									chapterId: 42,
									files: [
										{ name: '000001.webp', size: 1, uploaded: true, url: null },
									],
								},
							],
						},
					},
	);
	vi.stubGlobal('$fetch', api);
	await importer.upload();
	expect(api.mock.calls[0][1].body.chapters[0].chapterId).toBe(42);
	expect(importer.chapters.value[0].chapterId).toBe(42);
});
it('上下移动更新可见队列，上传文件名随确认后的顺序生成', () => {
	const importer = setup();
	const files = ['1.png', '2.png', '10.png'].map((sourceName) => ({
		sourceName,
		blob: new Blob(['a']),
		hash: sourceName,
		sourceHash: 's',
	}));
	importer.chapters.value = [
		{ clientId: 'c', title: '第一话', sourceName: 'x', sourceHash: 's', files },
	];
	const chapter = importer.chapters.value[0];
	importer.moveFile(chapter, 0, 1);
	expect(chapter.files.map((file) => file.sourceName)).toEqual([
		'2.png',
		'1.png',
		'10.png',
	]);
	importer.moveFile(chapter, 2, -1);
	expect(chapter.files.map((file) => file.sourceName)).toEqual([
		'2.png',
		'10.png',
		'1.png',
	]);
});
