import { uploadWithProgress } from '~/utils/upload/transfer';
import {
	computed,
	onBeforeUnmount,
	onMounted,
	reactive,
	ref,
	shallowRef,
} from 'vue';
import { z } from 'zod';
import type { ApiResponse } from '~/shared/types/api';
import type {
	ImportContentType,
	ImportSource,
	PreparedImportChapter,
	ProcessedImportFile,
	WorkerResponse,
} from '~/shared/types/upload-worker';
import { NovelIndexSchema } from '~/shared/dto/admin/upload';
import type { UploadBatchView } from '~/shared/dto/admin/upload';
import {
	digestBlob,
	mangaTargetName,
	matchResumeFiles,
	naturalFileOrder,
	retryUpload,
	runConcurrent,
	validateImportChapters,
} from '~/utils/upload/import';
import { parseNovelHtml } from '~/utils/upload/novel';

const fileRecord = z.object({
	name: z.string(),
	size: z.number(),
	hash: z.string(),
	sourceName: z.string(),
	sourceHash: z.string(),
});
const recoverySchema = z.object({
	requestId: z.string(),
	batchId: z.string().nullable(),
	contentType: z.enum(['Manga', 'Novel']),
	chapters: z.array(
		z.object({
			clientId: z.string(),
			chapterId: z.number().int().positive().optional(),
			title: z.string(),
			sourceName: z.string(),
			sourceHash: z.string(),
			files: z.array(fileRecord),
		}),
	),
});
type RecoveryRecord = z.infer<typeof recoverySchema>;
interface FileStatus {
	state: 'Pending' | 'Uploading' | 'Uploaded' | 'Failed';
	error?: string;
	progress?: number;
}
const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : '操作失败，请重试';

export function useChapterImport(
	workId: number,
	contentType: ImportContentType,
	target?: { id: number; title: string },
) {
	const chapters = ref<PreparedImportChapter[]>([]);
	const sources = shallowRef<ImportSource[]>([]);
	const busy = ref(false),
		phase = ref('等待选择文件'),
		error = ref(''),
		progress = ref(0),
		total = ref(0),
		prepared = ref(false);
	const recovery = ref<RecoveryRecord | null>(null);
	const fileStates = reactive<Record<string, FileStatus>>({});
	const storageKey = `moelian:chapter-import:${workId}:${contentType}${target ? `:chapter:${target.id}` : ''}`;
	let worker: Worker | null = null,
		controller: AbortController | null = null,
		disposed = false;
	let operation = 0;
	let resolveProcessing: (() => void) | null = null;
	const locked = computed(() => recovery.value !== null);
	const filesFor = (chapter: PreparedImportChapter) =>
		chapter.files.map((file, index) => ({
			...file,
			name: contentType === 'Manga' ? mangaTargetName(index) : file.sourceName,
		}));
	const canUpload = computed(
		() =>
			prepared.value &&
			chapters.value.length > 0 &&
			chapters.value.every(
				(c) => !c.error && c.files.length > 0 && c.files.every((f) => !f.error),
			),
	);
	const completedCount = computed(
		() => chapters.value.filter((c) => c.completed).length,
	);
	const uploadedCount = computed(
		() =>
			Object.values(fileStates).filter((s) => s.state === 'Uploaded').length,
	);
	const outputCount = computed(() =>
		chapters.value.reduce((n, c) => n + c.files.length, 0),
	);
	function persist(record: RecoveryRecord) {
		localStorage.setItem(storageKey, JSON.stringify(record));
		recovery.value = record;
	}
	function clearRecovery() {
		localStorage.removeItem(storageKey);
		recovery.value = null;
	}
	onMounted(() => {
		try {
			const stored = localStorage.getItem(storageKey);
			if (stored) recovery.value = recoverySchema.parse(JSON.parse(stored));
		} catch {
			error.value = '本地恢复记录无法读取，可放弃恢复后重新导入。';
			try {
				localStorage.removeItem(storageKey);
			} catch {}
		}
	});
	function cancel() {
		operation++;
		worker?.terminate();
		worker = null;
		resolveProcessing?.();
		resolveProcessing = null;
		controller?.abort();
		controller = null;
		busy.value = false;
		phase.value = '已取消，可重新处理或重试上传';
		for (const state of Object.values(fileStates))
			if (state.state === 'Uploading') state.state = 'Pending';
	}
	onBeforeUnmount(() => {
		disposed = true;
		cancel();
	});
	async function discard() {
		cancel();
		const saved = recovery.value;
		if (saved) {
			busy.value = true;
			try {
				await api('/api/admin/upload-batches/cancel', 'POST', {
					workId,
					requestId: saved.requestId,
				});
			} catch (err) {
				error.value = messageOf(err);
				busy.value = false;
				return;
			}
			busy.value = false;
		}
		clearRecovery();
		chapters.value = [];
		sources.value = [];
		prepared.value = false;
		Object.keys(fileStates).forEach((key) => delete fileStates[key]);
		phase.value = '等待选择文件';
		error.value = '';
	}
	async function api<T>(
		url: string,
		method: 'GET' | 'POST' = 'GET',
		body?: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<T> {
		const response = await $fetch<ApiResponse<T>>(url, {
			method,
			body,
			signal,
		});
		signal?.throwIfAborted();
		if (response.code !== 0 || response.data === undefined)
			throw Error(response.message || '请求失败');
		return response.data;
	}
	function restoreOrder() {
		const saved = recovery.value;
		if (!saved) return;
		if (
			contentType === 'Manga' &&
			saved.chapters.length !== chapters.value.length
		)
			throw Error('章节数量与原批次不匹配，请重新选择原文件');
		const pool = [...chapters.value];
		const ordered = saved.chapters.map((old) => {
			const current =
				contentType === 'Manga'
					? pool[0]
					: pool.find(
							(c) =>
								c.sourceName === old.sourceName &&
								c.sourceHash === old.sourceHash,
						);
			if (!current) throw Error('重新选择的文档与原批次不匹配');
			const files = old.files.map((f) => {
				const actual = current.files.find(
					(value) =>
						value.sourceName === f.sourceName &&
						value.sourceHash === f.sourceHash,
				);
				if (!actual) throw Error('重新选择的图片与原批次不匹配');
				return actual;
			});
			matchResumeFiles(
				old.files,
				files.map((file, i) => ({
					name: old.files[i].name,
					size: file.blob.size,
					hash: file.hash,
				})),
			);
			// Restore only the confirmed subset; removed preview pages need not be uploaded.
			return { ...current, clientId: old.clientId, title: old.title, files };
		});
		chapters.value = ordered;
	}
	async function prepare(selected: ImportSource[], restore = true) {
		if (busy.value) return;
		if (target && contentType === 'Novel' && selected.length !== 1) {
			error.value = '替换已有小说章节时请选择一个DOCX';
			return;
		}
		if (!selected.length) {
			error.value = '请选择文件';
			return;
		}
		if (new Set(selected.map((s) => s.name)).size !== selected.length) {
			error.value = '选择的文件存在重名，请使用文件夹或移除重复文件';
			return;
		}
		if (selected.some((s) => s.file.size > 512 * 1024 * 1024)) {
			error.value = '单个输入文件不能超过512MB，请拆分章节';
			return;
		}
		const operationId = ++operation;
		sources.value = [...selected].sort((a, b) =>
			naturalFileOrder(a.name, b.name),
		);
		chapters.value =
			contentType === 'Manga'
				? [
						{
							clientId: crypto.randomUUID(),
							title: recovery.value?.chapters[0]?.title || target?.title || '',
							sourceName: '',
							sourceHash: '',
							files: [],
						},
					]
				: [];
		Object.keys(fileStates).forEach((key) => delete fileStates[key]);
		busy.value = true;
		prepared.value = false;
		error.value = '';
		phase.value = '正在读取文件';
		progress.value = 0;
		total.value = 0;
		try {
			worker = new Worker(
				new URL('../workers/chapter-upload.worker.ts', import.meta.url),
				{ type: 'module' },
			);
		} catch {
			busy.value = false;
			error.value = '无法启动后台处理，请使用新版浏览器';
			return;
		}
		const finished = new Promise<void>((resolve) => {
			resolveProcessing = resolve;
		});
		const processingDone = () => {
			resolveProcessing?.();
			resolveProcessing = null;
		};
		let queue = Promise.resolve();
		worker.onerror = () => {
			if (operationId !== operation) return;
			error.value = '后台文件处理失败，请检查文件或更换浏览器';
			cancel();
		};
		worker.onmessage = ({ data }: { data: WorkerResponse }) => {
			queue = queue
				.then(async () => {
					if (disposed || !worker || operationId !== operation) return;
					if (data.type === 'progress') {
						phase.value = data.message;
						progress.value = data.done;
						total.value = data.total;
					} else if (data.type === 'manga-item') {
						chapters.value[0]?.files.push(data.file);
					} else if (data.type === 'novel-item') {
						const chapter: PreparedImportChapter = {
							clientId: crypto.randomUUID(),
							title:
								target?.title ||
								data.sourceName
									.split('/')
									.pop()
									?.replace(/\.docx$/i, '') ||
								'',
							sourceName: data.sourceName,
							sourceHash: data.sourceHash,
							files: [],
							error: data.error,
						};
						if (!chapter.error)
							try {
								const index = parseNovelHtml(
									data.html,
									new Set(
										data.images.map((image) =>
											image.name.replace(/\.[^.]+$/, ''),
										),
									),
								);
								NovelIndexSchema.parse(index);
								for (const image of data.images)
									chapter.files.push({
										sourceName: image.name,
										blob: image.blob,
										hash: await digestBlob(image.blob),
										sourceHash: data.sourceHash,
									});
								const blob = new Blob([JSON.stringify(index)], {
									type: 'application/json',
								});
								chapter.files.unshift({
									sourceName: 'index.json',
									blob,
									hash: await digestBlob(blob),
									sourceHash: data.sourceHash,
								});
							} catch (err) {
								chapter.error = messageOf(err);
							}
						if (operationId === operation) chapters.value.push(chapter);
					} else if (data.type === 'error') {
						error.value = data.message;
						worker?.terminate();
						worker = null;
						busy.value = false;
						phase.value = '处理失败';
						processingDone();
					} else if (data.type === 'done') {
						worker?.terminate();
						worker = null;
						busy.value = false;
						progress.value = total.value;
						if (
							chapters.value.some(
								(c) => c.error || c.files.some((f) => f.error),
							)
						) {
							phase.value = '部分文件处理失败，请重试失败项';
							processingDone();
							return;
						}
						if (restore) restoreOrder();
						prepared.value = true;
						phase.value = '处理完成，请检查标题和顺序后上传';
						processingDone();
					}
				})
				.catch((err) => {
					if (operationId !== operation) return;
					error.value = messageOf(err);
					worker?.terminate();
					worker = null;
					busy.value = false;
					phase.value = '处理失败';
					processingDone();
				});
		};
		try {
			// 选择列表来自 Vue ref；只把普通对象和原生 File 传入 Worker。
			worker.postMessage({
				type: contentType === 'Manga' ? 'manga' : 'novel',
				sources: sources.value.map((source) => ({
					name: source.name,
					file: source.file,
				})),
			});
		} catch (err) {
			error.value = messageOf(err);
			cancel();
		}

		await finished;
	}
	async function retryProcessing() {
		if (busy.value) return;
		const input = sources.value;
		const processingId = operation + 1;
		if (contentType === 'Novel') {
			const failed = new Set(
				chapters.value.filter((c) => c.error).map((c) => c.sourceName),
			);
			if (!failed.size) return;
			const successful = chapters.value.filter((c) => !c.error);
			await prepare(
				input.filter((s) => failed.has(s.name)),
				false,
			);
			if (disposed || operation !== processingId) return;
			chapters.value = [...successful, ...chapters.value].sort((a, b) =>
				naturalFileOrder(a.sourceName, b.sourceName),
			);
			sources.value = input;
		} else {
			const chapter = chapters.value[0];
			if (!chapter) return;
			const failed = chapter.files.filter((f) => f.error);
			if (!failed.length) return;
			const old = [...chapter.files];
			await prepare(
				failed.map((f) => ({
					name: f.sourceName,
					file: new File(
						[f.blob],
						f.sourceName.split('/').pop() || f.sourceName,
						{ type: f.blob.type },
					),
				})),
				false,
			);
			if (disposed || operation !== processingId) return;
			const outputs = chapters.value[0]?.files ?? [];
			chapters.value = [
				{
					...chapter,
					files: old.map((f) =>
						f.error
							? (outputs.find((n) => n.sourceName === f.sourceName) ?? f)
							: f,
					),
				},
			];
			sources.value = input;
		}
		prepared.value = chapters.value.every(
			(c) => !c.error && c.files.length > 0 && c.files.every((f) => !f.error),
		);
		if (prepared.value) {
			try {
				restoreOrder();
				phase.value = '处理完成，请检查标题和顺序后上传';
			} catch (err) {
				prepared.value = false;
				error.value = messageOf(err);
			}
		}
	}
	function moveChapter(index: number, delta: number) {
		if (busy.value || locked.value) return;
		const other = index + delta;
		if (other < 0 || other >= chapters.value.length) return;
		[chapters.value[index], chapters.value[other]] = [
			chapters.value[other],
			chapters.value[index],
		];
	}
	function moveFile(
		chapter: PreparedImportChapter,
		index: number,
		delta: number,
	) {
		if (busy.value || locked.value) return;
		const other = index + delta;
		if (other < 0 || other >= chapter.files.length) return;
		[chapter.files[index], chapter.files[other]] = [
			chapter.files[other],
			chapter.files[index],
		];
	}
	async function upload() {
		if (busy.value || !canUpload.value) return;
		const operationId = ++operation;
		try {
			validateImportChapters(
				chapters.value.map((chapter) => ({
					title: chapter.title,
					files: filesFor(chapter).map((f) => ({
						name: f.name,
						size: f.blob.size,
					})),
				})),
			);
			busy.value = true;
			error.value = '';
			phase.value = '正在创建或恢复上传批次';
			total.value = outputCount.value;
			progress.value = uploadedCount.value;
			controller = new AbortController();
			const signal = controller.signal;
			let saved = recovery.value;
			if (!saved) {
				saved = {
					requestId: crypto.randomUUID(),
					batchId: null,
					contentType,
					chapters: chapters.value.map((chapter) => ({
						clientId: chapter.clientId,
						title: chapter.title.trim(),
						chapterId: target?.id,
						sourceName: chapter.sourceName,
						sourceHash: chapter.sourceHash,
						files: filesFor(chapter).map((f) => ({
							name: f.name,
							size: f.blob.size,
							hash: f.hash,
							sourceName: f.sourceName,
							sourceHash: f.sourceHash,
						})),
					})),
				};
				persist(saved);
			}
			if (!saved.batchId) {
				const result = await api<{ id: string }>(
					'/api/admin/upload-batches',
					'POST',
					{
						requestId: saved.requestId,
						workId,
						contentType,
						chapters: saved.chapters.map((c) => ({
							clientId: c.clientId,
							title: c.title,
							chapterId: c.chapterId,
							files: c.files.map((f) => ({ name: f.name, size: f.size })),
						})),
					},
					signal,
				);
				saved = { ...saved, batchId: result.id };
				persist(saved);
			}
			const batchId = saved.batchId;
			let batch = await api<UploadBatchView>(
				`/api/admin/upload-batches/${batchId}`,
				'GET',
				undefined,
				signal,
			);
			if (batch.status === 'Expired')
				throw Error('上传批次已过期，请放弃恢复后重新导入');
			for (const chapter of chapters.value) {
				signal.throwIfAborted();
				const remote = batch.chapters.find(
					(c) => c.clientId === chapter.clientId,
				);
				if (!remote) throw Error('批次章节不匹配');
				if (remote.chapterId !== null) {
					chapter.completed = true;
					chapter.chapterId = remote.chapterId;
					for (const file of remote.files)
						fileStates[`${chapter.clientId}:${file.name}`] = {
							state: 'Uploaded',
						};
					progress.value = uploadedCount.value;
					continue;
				}
				chapter.uploadError = undefined;
				phase.value = `正在上传：${chapter.title}`;
				const local = filesFor(chapter);
				await runConcurrent(remote.files, 3, async (file) => {
					signal.throwIfAborted();
					const key = `${chapter.clientId}:${file.name}`;
					if (file.uploaded) {
						fileStates[key] = { state: 'Uploaded', progress: 100 };
						progress.value = uploadedCount.value;
						return;
					}
					const input = local.find(
						(f) => f.name === file.name && f.blob.size === file.size,
					);
					if (!input || !file.url) {
						fileStates[key] = {
							state: 'Failed',
							error: '文件或上传地址不匹配',
						};
						return;
					}
					fileStates[key] = { state: 'Uploading' };
					try {
						let attempt = 0;
						let target = file;
						let issuedAt = Date.now();
						await retryUpload(async () => {
							if (attempt++ > 0 || Date.now() - issuedAt > 60_000) {
								const refreshed = await api<UploadBatchView>(
									`/api/admin/upload-batches/${batchId}`,
									'GET',
									undefined,
									signal,
								);
								const found = refreshed.chapters
									.find((c) => c.clientId === chapter.clientId)
									?.files.find(
										(f) => f.name === file.name && f.size === file.size,
									);
								if (!found) throw Error('批次文件不匹配');
								target = found;
								issuedAt = Date.now();
							}
							if (target.uploaded) return;
							if (!target.url) throw Error('上传地址已失效，请恢复批次');
							fileStates[key] = { state: 'Uploading', progress: 0 };
							await uploadWithProgress(
								target.url,
								input.blob,
								signal,
								(percent) => {
									if (!signal.aborted)
										fileStates[key] = { state: 'Uploading', progress: percent };
								},
							);
							signal.throwIfAborted();
						}, signal);
						fileStates[key] = { state: 'Uploaded', progress: 100 };
						progress.value = uploadedCount.value;
					} catch (err) {
						if (signal.aborted) throw err;
						fileStates[key] = {
							state: 'Failed',
							error: '文件上传失败，请重试',
						};
					}
				});
				if (
					remote.files.some(
						(f) =>
							fileStates[`${chapter.clientId}:${f.name}`]?.state !== 'Uploaded',
					)
				) {
					chapter.uploadError = '存在上传失败文件，点击重试上传';
					continue;
				}
				phase.value = `正在校验：${chapter.title}`;
				try {
					const result = await api<{ chapterId: number }>(
						`/api/admin/upload-batches/${batchId}/chapters/${chapter.clientId}/complete`,
						'POST',
						{},
						signal,
					);
					chapter.completed = true;
					chapter.chapterId = result.chapterId;
				} catch (err) {
					if (signal.aborted) throw err;
					chapter.uploadError = messageOf(err);
				}
				// Refresh signatures for later chapters so long imports do not use expired URLs.
				batch = await api<UploadBatchView>(
					`/api/admin/upload-batches/${batchId}`,
					'GET',
					undefined,
					signal,
				);
			}
			if (chapters.value.every((c) => c.completed)) {
				clearRecovery();
				phase.value = '全部章节上传并校验完成，可返回列表发布';
			} else phase.value = '部分章节尚未完成，点击重试上传仅补传失败项';
		} catch (err) {
			if (operationId === operation) error.value = messageOf(err);
		} finally {
			if (operationId === operation) {
				busy.value = false;
				controller = null;
			}
		}
	}
	return {
		chapters,
		sources,
		busy,
		phase,
		error,
		progress,
		total,
		prepared,
		recovery,
		locked,
		canUpload,
		completedCount,
		uploadedCount,
		outputCount,
		fileStates,
		filesFor,
		prepare,
		retryProcessing,
		upload,
		cancel,
		discard,
		moveChapter,
		moveFile,
	};
}
