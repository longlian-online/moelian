import JSZip from 'jszip';
import mammoth from 'mammoth';
import type {
	ImportSource,
	WorkerRequest,
	WorkerResponse,
} from '../shared/types/upload-worker';
import {
	digestBlob,
	isMangaImage,
	naturalFileOrder,
} from '../utils/upload/import';

const send = (message: WorkerResponse) => self.postMessage(message);
const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : '文件处理失败';
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

async function manga(sources: ImportSource[], originalSources: string[] = []) {
	const originals = new Set(originalSources);
	const images: Array<{ name: string; read: () => Promise<Blob> }> = [];
	for (const source of sources) {
		if (/\.zip$/i.test(source.name)) {
			const zip = await JSZip.loadAsync(source.file);
			const entries = Object.values(zip.files).filter(
				(entry) =>
					!entry.dir &&
					!entry.name.startsWith('__MACOSX/') &&
					isMangaImage(entry.name),
			);
			for (const entry of entries)
				images.push({
					name: `${source.name}/${entry.name}`,
					read: () => entry.async('blob'),
				});
		} else if (isMangaImage(source.name))
			images.push({ name: source.name, read: async () => source.file });
		else throw Error(`不支持的漫画文件：${source.name}，请选择 ZIP 或图片`);
	}
	if (!images.length) throw Error('没有找到支持的图片');
	if (images.length > 1000) throw Error('单次最多处理1000张图片，请拆分章节');
	images.sort((a, b) => naturalFileOrder(a.name, b.name));
	if (new Set(images.map((image) => image.name)).size !== images.length)
		throw Error('存在重名图片，请检查文件');
	let totalBytes = 0;
	for (let i = 0; i < images.length; i++) {
		const image = images[i];
		let bitmap: ImageBitmap | undefined;
		let source: Blob | undefined;
		send({
			type: 'progress',
			message: `正在转换 ${image.name}`,
			done: i,
			total: images.length,
		});
		try {
			source = await image.read();
			totalBytes += source.size;
			if (totalBytes > MAX_TOTAL_BYTES)
				throw Error('解压后的图片总大小超过1GB，请拆分章节');
			const sourceHash = await digestBlob(source);
			if (originals.has(image.name)) {
				if (source.size > 50 * 1024 * 1024)
					throw Error('原图不能超过50MB，请选择更小的文件');
				send({
					type: 'manga-item',
					file: {
						sourceName: image.name,
						blob: source,
						hash: sourceHash,
						sourceHash,
						original: true,
					},
				});
				continue;
			}
			if (!self.OffscreenCanvas || !self.createImageBitmap)
				throw Error('当前浏览器不支持后台图片转换，请使用新版 Chrome / Edge');
			bitmap = await createImageBitmap(source);
			if (
				bitmap.width > 16383 ||
				bitmap.height > 16383 ||
				bitmap.width * bitmap.height > 60_000_000
			)
				throw Error(
					'图片尺寸过大，请先分割图片（最长边16383像素，最多6000万像素）',
				);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const context = canvas.getContext('2d');
			if (!context) throw Error('无法创建图片画布');
			context.drawImage(bitmap, 0, 0);
			const blob = await canvas.convertToBlob({
				type: 'image/webp',
				quality: 0.9,
			});
			if (blob.type !== 'image/webp')
				throw Error('浏览器无法生成 WebP，请更换浏览器');
			const useOriginal = blob.size >= source.size;
			const output = useOriginal ? source : blob;
			if (output.size > 50 * 1024 * 1024)
				throw Error('上传图片不能超过50MB，请选择更小的文件');
			send({
				type: 'manga-item',
				file: {
					sourceName: image.name,
					blob: output,
					hash: useOriginal ? sourceHash : await digestBlob(output),
					original: useOriginal,
					originalSize: source.size,
					sourceHash,
				},
			});
		} catch (error) {
			send({
				type: 'manga-item',
				file: {
					sourceName: image.name,
					blob: source ?? new Blob(),
					hash: '',
					sourceHash: source ? await digestBlob(source) : '',
					error: messageOf(error),
					original: originals.has(image.name),
				},
			});
			if (totalBytes > MAX_TOTAL_BYTES)
				throw Error('解压后总大小超过1GB，已停止处理，请拆分章节');
		} finally {
			bitmap?.close();
		}
	}
}
async function novel(sources: ImportSource[]) {
	if (sources.length > 100) throw Error('单次最多100个DOCX章节');
	for (let i = 0; i < sources.length; i++) {
		const source = sources[i];
		send({
			type: 'progress',
			message: `正在解析 ${source.name}`,
			done: i,
			total: sources.length,
		});
		let sourceHash = '';
		try {
			if (!/\.docx$/i.test(source.name)) throw Error('小说仅支持 DOCX');
			sourceHash = await digestBlob(source.file);
			const images: Array<{ name: string; blob: Blob }> = [];
			let imageNo = 0;
			const result = await mammoth.convertToHtml(
				{ arrayBuffer: await source.file.arrayBuffer() },
				{
					convertImage: mammoth.images.imgElement(async (image) => {
						const ext = (
							{
								'image/png': 'png',
								'image/jpeg': 'jpg',
								'image/gif': 'gif',
								'image/webp': 'webp',
								'image/bmp': 'bmp',
								'image/avif': 'avif',
							} as Record<string, string>
						)[image.contentType];
						if (!ext)
							throw Error(`文档包含不支持的插图格式：${image.contentType}`);
						const name = `placeholder_${++imageNo}.${ext}`;
						const base64 = await image.read('base64');
						const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
						images.push({
							name,
							blob: new Blob([bytes], { type: image.contentType }),
						});
						return { src: name.replace(/\.[^.]+$/, '') };
					}),
				},
			);
			send({
				type: 'novel-item',
				sourceName: source.name,
				sourceHash,
				html: result.value,
				images: images.sort((a, b) => naturalFileOrder(a.name, b.name)),
			});
		} catch (error) {
			send({
				type: 'novel-item',
				sourceName: source.name,
				sourceHash,
				html: '',
				images: [],
				error: messageOf(error),
			});
		}
	}
}
self.onmessage = async ({ data }: { data: WorkerRequest }) => {
	try {
		if (data.type === 'manga') await manga(data.sources, data.originalSources);
		else await novel(data.sources);
		send({ type: 'done' });
	} catch (error) {
		send({ type: 'error', message: messageOf(error) });
	}
};
