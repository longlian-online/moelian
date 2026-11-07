import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { resolve, join, dirname, basename, extname } from 'node:path';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { XMLParser } from 'fast-xml-parser';
import { CliError, digest } from './core.mjs';

const imagePattern = /\.(png|jpe?g|webp|bmp|avif)$/i;
const natural = (a, b) =>
	a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) ||
	a.name.localeCompare(b.name, 'en');
const MAX_FILE = 512 * 1024 * 1024,
	MAX_TOTAL = 2 * 1024 * 1024 * 1024;
async function walk(path, filter) {
	const info = await stat(path);
	if (!info.isDirectory())
		return filter(path) ? [{ name: basename(path), path }] : [];
	const out = [];
	for (const entry of await readdir(path, { withFileTypes: true })) {
		if (entry.name.startsWith('.')) continue;
		const child = join(path, entry.name);
		// Symlinks are intentionally not traversed, avoiding cycles and unintended external files.
		if (entry.isDirectory())
			for (const file of await walk(child, filter))
				out.push({ ...file, name: `${entry.name}/${file.name}` });
		else if (entry.isFile() && filter(child))
			out.push({ name: entry.name, path: child });
	}
	return out;
}
async function imageInputs(inputs) {
	const images = [];
	let total = 0;
	for (const input of inputs) {
		if (extname(input).toLowerCase() === '.zip') {
			const info = await stat(input);
			if (info.size > MAX_FILE)
				throw new CliError('单个 ZIP 不可超过 512 MB', 2);
			const zip = await JSZip.loadAsync(await readFile(input));
			for (const entry of Object.values(zip.files)) {
				if (
					entry.dir ||
					entry.name.startsWith('__MACOSX/') ||
					!imagePattern.test(entry.name)
				)
					continue;
				images.push({
					name: entry.name,
					read: () => entry.async('nodebuffer'),
				});
			}
		} else
			for (const entry of await walk(input, (p) => imagePattern.test(p)))
				images.push({ ...entry, read: () => readFile(entry.path) });
	}
	images.sort(natural);
	if (!images.length || images.length > 1000)
		throw new CliError('漫画需要 1 至 1000 张支持的图片', 2);
	return images.map((image) => ({
		...image,
		read: async () => {
			const buffer = await image.read();
			total += buffer.length;
			if (buffer.length > MAX_FILE || total > MAX_TOTAL)
				throw new CliError(
					'解压图片体积超出限制（单张 512 MB / 总计 2 GB）',
					2,
				);
			return buffer;
		},
	}));
}
async function saveFile(output, clientId, name, buffer, source) {
	if (name === 'index.json' && buffer.length > 10 * 1024 * 1024)
		throw new CliError('小说索引不能超过10MB', 2);
	if (buffer.length > 50 * 1024 * 1024)
		throw new CliError('处理后单文件超过 50 MB，请拆分内容后重试', 2);
	const folder = join(output, clientId);
	await mkdir(folder, { recursive: true });
	const path = join(clientId, name);
	await writeFile(join(output, path), buffer);
	return {
		path,
		name,
		size: buffer.length,
		sha256: digest(buffer),
		...(source ? { source } : {}),
	};
}
async function novelFiles(input, output, clientId) {
	const files = [];
	let imageNo = 0;
	const { value: html } = await mammoth.convertToHtml(
		{ path: input },
		{
			convertImage: mammoth.images.imgElement(async (image) => {
				const types = {
					'image/png': 'png',
					'image/jpeg': 'jpg',
					'image/gif': 'gif',
					'image/webp': 'webp',
					'image/avif': 'avif',
					'image/bmp': 'bmp',
				};
				const ext = types[image.contentType];
				if (!ext)
					throw new CliError(
						'DOCX 含浏览器不支持的插图格式，请转换为 PNG/JPEG 后重试',
						2,
					);
				if (imageNo >= 999)
					throw new CliError(
						'小说单章节最多999张插图（加索引共1000个文件）',
						2,
					);
				const stem = `placeholder_${++imageNo}`;
				const buffer = await image.read();
				files.push(await saveFile(output, clientId, `${stem}.${ext}`, buffer));
				return { src: stem };
			}),
		},
	);
	const content = parseNovelHtml(
		html,
		new Set(files.map((file) => file.name.replace(/\.[^.]+$/, ''))),
	);
	files.unshift(
		await saveFile(
			output,
			clientId,
			'index.json',
			Buffer.from(JSON.stringify(content)),
		),
	);
	return files;
}
export function parseNovelHtml(html, images) {
	const parser = new XMLParser({
		preserveOrder: true,
		ignoreAttributes: false,
		attributeNamePrefix: '@_',
		trimValues: false,
		parseTagValue: false,
		htmlEntities: true,
		unpairedTags: ['img', 'br', 'hr'],
	});
	const result = [];
	let text = '';
	const blocks = new Set([
		'p',
		'div',
		'h1',
		'h2',
		'h3',
		'h4',
		'h5',
		'h6',
		'li',
		'tr',
		'blockquote',
	]);
	const flush = () => {
		const content = text.trim();
		if (content) result.push({ type: 'text', content });
		text = '';
	};
	function walk(nodes) {
		for (const node of nodes) {
			if (Object.hasOwn(node, '#text')) {
				text += String(node['#text']);
				continue;
			}
			for (const [tag, children] of Object.entries(node)) {
				if (
					tag === ':@' ||
					['script', 'style', 'iframe', 'object'].includes(tag)
				)
					continue;
				if (tag === 'img') {
					flush();
					const url = node[':@']?.['@_src'];
					if (!images.has(url))
						throw new CliError('文档中的插图未能正确提取', 2);
					result.push({ type: 'img', url });
					continue;
				}
				if (tag === 'br') {
					text += '\n';
					continue;
				}
				if (blocks.has(tag)) flush();
				if (Array.isArray(children)) walk(children);
				if (blocks.has(tag)) flush();
			}
		}
	}
	walk(parser.parse(html));
	flush();
	if (!result.length) throw new CliError('DOCX 没有可导入的正文或插图', 2);
	if (
		result.length > 100000 ||
		result.some(
			(item) => item.type === 'text' && item.content.length > 2_000_000,
		)
	)
		throw new CliError('小说正文索引超过限制', 2);
	return result;
}

export async function prepareImport({
	type,
	workId,
	inputs,
	output,
	title = undefined,
	onProgress = () => {},
}) {
	if (
		!['manga', 'novel'].includes(type) ||
		!Number.isSafeInteger(workId) ||
		workId < 1 ||
		!Array.isArray(inputs) ||
		!inputs.length ||
		!output
	)
		throw new CliError(
			'preview 需要 --type manga|novel、--work-id、--input 和 --output',
			2,
		);
	const destination = resolve(output);
	await mkdir(dirname(destination), { recursive: true });
	try {
		await mkdir(destination);
	} catch (error) {
		if (error.code === 'EEXIST')
			throw new CliError('输出目录已存在，请使用新目录，避免覆盖原任务', 2);
		throw error;
	}
	const manifest = {
		version: 1,
		requestId: randomUUID(),
		workId,
		contentType: type === 'manga' ? 'Manga' : 'Novel',
		chapters: [],
	};
	const failures = [];
	if (type === 'manga') {
		const chapterTitle =
			title?.trim() || basename(inputs[0], extname(inputs[0]));
		if (!chapterTitle || chapterTitle.length > 128)
			throw new CliError('漫画章节标题需要 1 至 128 个字符', 2);
		const clientId = randomUUID(),
			files = [],
			images = await imageInputs(inputs),
			sharp = (await import('sharp')).default;
		for (let i = 0; i < images.length; i++) {
			const image = images[i];
			let buffer;
			try {
				buffer = await sharp(await image.read(), { failOn: 'error' })
					.rotate()
					.webp({ quality: 90 })
					.toBuffer();
			} catch (error) {
				if (error instanceof CliError) throw error;
				throw new CliError(`图片转换失败：${image.name}`, 2);
			}
			files.push(
				await saveFile(
					destination,
					clientId,
					`${String(i + 1).padStart(6, '0')}.webp`,
					buffer,
					image.name,
				),
			);
			onProgress({ stage: 'prepare', done: i + 1, total: images.length });
		}
		manifest.chapters.push({ clientId, title: chapterTitle, files });
	} else {
		const documents = [];
		for (const input of inputs)
			documents.push(...(await walk(input, (p) => /\.docx$/i.test(p))));
		documents.sort(natural);
		if (!documents.length || documents.length > 100)
			throw new CliError('小说需要 1 至 100 个 DOCX', 2);
		const titles = new Set();
		for (let i = 0; i < documents.length; i++) {
			const document = documents[i],
				chapterTitle = basename(document.name, extname(document.name)).trim(),
				clientId = randomUUID();
			if (
				!chapterTitle ||
				chapterTitle.length > 128 ||
				titles.has(chapterTitle)
			)
				throw new CliError(
					'文件名生成的标题为空、重复或超过 128 字，请调整文件名后重试',
					2,
				);
			titles.add(chapterTitle);
			try {
				const files = await novelFiles(document.path, destination, clientId);
				manifest.chapters.push({ clientId, title: chapterTitle, files });
			} catch (error) {
				failures.push({
					source: document.name,
					error: error instanceof CliError ? error.message : 'DOCX 解析失败',
				});
			}
			onProgress({ stage: 'prepare', done: i + 1, total: documents.length });
		}
	}
	if (!manifest.chapters.length)
		throw new CliError('没有成功处理的章节，请检查文件并重新 preview', 2);
	const path = join(destination, 'manifest.json');
	await writeFile(path, JSON.stringify(manifest, null, 2));
	return {
		success: failures.length === 0,
		failures,
		manifest: path,
		workId,
		contentType: manifest.contentType,
		chapters: manifest.chapters.map((c) => ({
			clientId: c.clientId,
			title: c.title,
			files: c.files.length,
			bytes: c.files.reduce((n, f) => n + f.size, 0),
		})),
	};
}
