import { afterEach, expect, test } from 'vitest';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { prepareImport } from '../../../scripts/moelian-cli/prepare.mjs';
import { loadPrepared } from '../../../scripts/moelian-cli/core.mjs';
const dirs: string[] = [];
async function temp() {
	const dir = await mkdtemp(join(tmpdir(), 'moelian-prepare-'));
	dirs.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
	);
});

test('漫画 ZIP 自然排序转换为原尺寸 WebP，并生成可校验清单', async () => {
	const sharp = (await import('sharp')).default;
	const png = await sharp({
		create: { width: 17, height: 23, channels: 3, background: '#fff' },
	})
		.png()
		.toBuffer();
	const dir = await temp();
	const zip = new JSZip();
	zip.file('10.png', png);
	zip.file('2.png', png);
	zip.file('1.png', png);
	zip.file('__MACOSX/._1.png', 'ignored');
	const input = join(dir, 'chapter.zip');
	await writeFile(input, await zip.generateAsync({ type: 'nodebuffer' }));
	const result = await prepareImport({
		type: 'manga',
		workId: 1,
		inputs: [input],
		output: join(dir, 'prepared'),
		title: '第一章',
	});
	const prepared = await loadPrepared(result.manifest);
	expect(prepared.manifest.chapters[0].files.map((f) => f.source)).toEqual([
		'1.png',
		'2.png',
		'10.png',
	]);
	expect(prepared.request.chapters[0].files.map((f) => f.name)).toEqual([
		'000001.webp',
		'000002.webp',
		'000003.webp',
	]);
	const image = await sharp(
		prepared.manifest.chapters[0].files[0].absolutePath,
	).metadata();
	expect(image.format).toBe('webp');
	expect([image.width, image.height]).toEqual([17, 23]);
});

async function docx(text: string) {
	const zip = new JSZip();
	zip.file(
		'[Content_Types].xml',
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
	);
	zip.file(
		'_rels/.rels',
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
	);
	zip.file(
		'word/document.xml',
		`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
	);
	return zip.generateAsync({ type: 'nodebuffer' });
}

test('多个 DOCX 每个创建一个章节，按文件名排序且保留正文', async () => {
	const dir = await temp();
	await writeFile(join(dir, '10.docx'), await docx('第十章正文'));
	await writeFile(join(dir, '2.docx'), await docx('第二章正文'));
	const result = await prepareImport({
		type: 'novel',
		workId: 2,
		inputs: [join(dir, '10.docx'), join(dir, '2.docx')],
		output: join(dir, 'prepared'),
	});
	const prepared = await loadPrepared(result.manifest);
	expect(prepared.request.chapters.map((c) => c.title)).toEqual(['2', '10']);
	expect(
		JSON.parse(
			await readFile(
				prepared.manifest.chapters[0].files[0].absolutePath,
				'utf8',
			),
		),
	).toEqual([{ type: 'text', content: '第二章正文' }]);
});

test('批量小说中损坏 DOCX 不丢失其他成功章节的预览', async () => {
	const dir = await temp();
	await writeFile(join(dir, '1.docx'), await docx('正常正文'));
	await writeFile(join(dir, '2.docx'), 'broken');
	const result = await prepareImport({
		type: 'novel',
		workId: 2,
		inputs: [join(dir, '1.docx'), join(dir, '2.docx')],
		output: join(dir, 'prepared'),
	});
	expect(result.success).toBe(false);
	expect(result.failures).toEqual([
		{ source: '2.docx', error: 'DOCX 解析失败' },
	]);
	const prepared = await loadPrepared(result.manifest);
	expect(prepared.request.chapters.map((c) => c.title)).toEqual(['1']);
});

test('小说HTML索引与网页保持一致，合并行内文字并保留插图与换行', async () => {
	const { parseNovelHtml } =
		await import('../../../scripts/moelian-cli/prepare.mjs');
	expect(
		parseNovelHtml(
			'<p>正文<strong>加粗</strong> &amp; 尾部<br/>换行<img src="placeholder_1"/>图后</p>',
			new Set(['placeholder_1']),
		),
	).toEqual([
		{ type: 'text', content: '正文加粗 & 尾部\n换行' },
		{ type: 'img', url: 'placeholder_1' },
		{ type: 'text', content: '图后' },
	]);
	expect(() =>
		parseNovelHtml('<p><img src="missing"/></p>', new Set()),
	).toThrow('插图');
});
