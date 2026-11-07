import logger from '~/server/lib/winston';
import type {
	UploadBatchCreateReq,
	UploadBatchView,
	UploadManifestFile,
} from '~/shared/dto/admin/upload';
import {
	NovelIndexSchema,
	UploadManifestFiles,
} from '~/shared/dto/admin/upload';
import { uuidv7 } from 'uuidv7';
import * as repo from '~/server/repository/upload';
import {
	getPresignedUploadUrl,
	listDirectoryObjects,
	readTextObject,
	deleteObjectByKey,
	promoteDirectoryObjects,
} from './cos';
import {
	BusinessException,
	DATA_NOT_EXISTS,
	UNAUTHORIZED_OPERATION,
} from '~/server/types/business_exception';

const failure = (message: string) => new BusinessException(40012, message);
const ownedBatch = async (id: string, ownerId: number) => {
	const batch = await repo.getBatch(id);
	if (!batch) throw new DATA_NOT_EXISTS();
	if (batch.owner_id !== ownerId) throw new UNAUTHORIZED_OPERATION();
	return batch;
};
const ensurePending = (batch: repo.UploadBatchRecord) => {
	if (batch.status !== 'Pending' || batch.expires_at <= new Date())
		throw failure('上传批次已过期或已完成');
};
export const createUploadBatch = (
	data: UploadBatchCreateReq,
	ownerId: number,
) => repo.createBatch(data, ownerId);

export const getUploadBatch = async (
	id: string,
	ownerId: number,
): Promise<UploadBatchView> => {
	const batch = await ownedBatch(id, ownerId);
	if (batch.status === 'Pending') {
		ensurePending(batch);
		if (!(await repo.touchBatch(id, ownerId))) throw failure('上传批次已过期');
	}
	const chapters = [];
	const objects =
		batch.status === 'Pending' &&
		batch.chapters.some((c) => c.chapter_id === null)
			? await listDirectoryObjects(`UploadStaging/${batch.id}/`)
			: [];
	const sizes = new Map(objects.map((o) => [o.key, o.size]));
	for (const entry of batch.chapters) {
		const files = UploadManifestFiles.parse(entry.files).map((file) => {
			const uploaded =
				entry.chapter_id !== null ||
				sizes.get(entry.prefix + file.name) === file.size;
			return {
				...file,
				uploaded,
				url:
					!uploaded && batch.status === 'Pending'
						? getPresignedUploadUrl({ key: entry.prefix + file.name })
						: null,
			};
		});
		chapters.push({
			clientId: entry.client_id,
			title: entry.title,
			chapterId: entry.chapter_id,
			files,
		});
	}
	return { id: batch.id, status: batch.status, chapters };
};
export const completeUploadChapter = async (
	id: string,
	clientId: string,
	ownerId: number,
) => {
	const batch = await ownedBatch(id, ownerId);
	const entry = batch.chapters.find((c) => c.client_id === clientId);
	if (!entry) throw new DATA_NOT_EXISTS();
	if (entry.chapter_id !== null) return { chapterId: entry.chapter_id };
	ensurePending(batch);
	if (!(await repo.touchBatch(id, ownerId))) throw failure('上传批次已过期');
	const files = UploadManifestFiles.parse(entry.files);
	const objects = await listDirectoryObjects(entry.prefix);
	await validateProduct(entry.prefix, files, batch.content_type, objects);
	const finalPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-${uuidv7()}/`;
	// 先登记待清理产物，进程中断或并发确认落败时仍能回收部分复制的文件。
	const candidateId = await repo.createProductCandidate(
		batch.content_type,
		finalPrefix,
		files.reduce((sum, f) => sum + f.size, 0),
	);
	let refreshedAt = Date.now();
	const copied = await promoteDirectoryObjects(
		entry.prefix,
		finalPrefix,
		files,
		async () => {
			if (Date.now() - refreshedAt > 60_000) {
				await repo.touchProductCandidate(candidateId);
				refreshedAt = Date.now();
			}
		},
	);
	await validateProduct(finalPrefix, files, batch.content_type, copied);
	return {
		chapterId: await repo.completeChapter(id, clientId, ownerId, candidateId),
	};
};

async function validateProduct(
	prefix: string,
	files: UploadManifestFile[],
	type: 'Manga' | 'Novel',
	objects: Array<{ key: string; size: number }>,
) {
	const sizes = new Map(objects.map((o) => [o.key, o.size]));
	if (
		objects.length !== files.length ||
		files.some((f) => sizes.get(prefix + f.name) !== f.size)
	)
		throw failure('文件缺失或大小不符，请重试上传');
	if (type === 'Novel') {
		const index = files.find((f) => f.name === 'index.json');
		if (!index || index.size > 10 * 1024 * 1024)
			throw failure('小说索引过大或缺失');
		let blocks;
		try {
			blocks = NovelIndexSchema.parse(
				JSON.parse(await readTextObject(prefix + 'index.json')),
			);
		} catch {
			throw failure('小说索引格式错误');
		}
		const imageNames = new Set(
			files
				.filter((f) => f.name !== 'index.json')
				.map((f) => f.name.replace(/\.[^.]+$/, '')),
		);
		if (blocks.some((b) => b.type === 'img' && !imageNames.has(b.url)))
			throw failure('小说索引引用了不存在的插图');
	}
}

export const cleanExpiredUploads = async () => {
	const batches = await repo.expireBatches();
	for (const batch of batches) {
		try {
			for (const chapter of batch.Chapters) {
				// 这里只处理临时目录；正式目录由 Resource 的生命周期管理。
				if (!chapter.prefix.startsWith('UploadStaging/')) continue;
				await deleteObjectByKey(chapter.prefix);
			}
			await repo.markBatchCleaned(batch.id);
		} catch (error) {
			logger.warn(`上传批次 ${batch.id} 清理失败，将在下次重试`, error);
		}
	}
};

export const cancelUploadBatch = (
	workId: number,
	requestId: string,
	ownerId: number,
) => repo.cancelBatch(workId, requestId, ownerId);
