// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { readDroppedFiles } from '~/utils/upload/drop';
it('拖入文件时即使浏览器只提供 files 也能读取', async () => {
	const file = new File(['x'], '1.png');
	const transfer = { files: [file] } as unknown as DataTransfer;
	expect(await readDroppedFiles(transfer)).toEqual([{ name: '1.png', file }]);
});

import { uploadFileName, acceptsUploadFile } from '~/utils/upload/drop';
it('只展示原文件名，漫画拒绝压缩包，小说接受DOCX', () => {
	expect(uploadFileName('1.zip/1/4.jpg')).toBe('4.jpg');
	expect(uploadFileName('第一卷/第一章.docx')).toBe('第一章.docx');
	expect(acceptsUploadFile('1.zip', 'Manga')).toBe(false);
	expect(acceptsUploadFile('folder/1.jpg', 'Manga')).toBe(true);
	expect(acceptsUploadFile('folder/第一章.docx', 'Novel')).toBe(true);
	expect(acceptsUploadFile('folder/1.zip', 'Novel')).toBe(false);
});
