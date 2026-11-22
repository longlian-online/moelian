import { describe, expect, it } from 'vitest';

import { UploadBatchCreateReq } from '~/shared/dto/admin/upload';

const manga = () => ({
  requestId: 'request-1',
  workId: 1,
  contentType: 'Manga',
  chapters: [
    {
      clientId: 'chapter-1',
      title: '第一话',
      files: [{ name: '000001.webp', size: 123 }],
    },
  ],
});
describe('直传清单边界校验', () => {
  it('接受顺序命名漫画和安全的小说资源', () => {
    expect(UploadBatchCreateReq.parse(manga()).chapters).toHaveLength(1);
    expect(
      UploadBatchCreateReq.safeParse({
        ...manga(),
        contentType: 'Novel',
        chapters: [
          {
            clientId: 'a',
            title: '一',
            files: [
              { name: 'index.json', size: 2 },
              { name: 'placeholder_1.png', size: 42 },
            ],
          },
        ],
      }).success,
    ).toBe(true);
  });
  it.each(['../000001.webp', '/000001.webp', 'image.png', '000002.webp'])(
    '拒绝路径或不连续漫画文件名 %s',
    (name) => {
      const data = manga();
      data.chapters[0].files[0].name = name;
      expect(UploadBatchCreateReq.safeParse(data).success).toBe(false);
    },
  );
  it('拒绝重复标题、重复标识、空文件及小数大小', () => {
    const data = manga();
    data.chapters.push({ ...data.chapters[0] });
    expect(UploadBatchCreateReq.safeParse(data).success).toBe(false);
    expect(
      UploadBatchCreateReq.safeParse({
        ...manga(),
        chapters: [{ clientId: 'x', title: '一', files: [] }],
      }).success,
    ).toBe(false);
    const fraction = manga();
    fraction.chapters[0].files[0].size = 1.2;
    expect(UploadBatchCreateReq.safeParse(fraction).success).toBe(false);
  });
  it('小说必须有唯一索引且图片标识不能因去扩展名而冲突', () => {
    const data = {
      ...manga(),
      contentType: 'Novel',
      chapters: [
        {
          clientId: 'a',
          title: '一',
          files: [
            { name: 'a.png', size: 1 },
            { name: 'a.jpg', size: 1 },
          ],
        },
      ],
    };
    expect(UploadBatchCreateReq.safeParse(data).success).toBe(false);
    data.chapters[0].files.push({ name: 'index.json', size: 2 });
    expect(UploadBatchCreateReq.safeParse(data).success).toBe(false);
  });
});

it('接受WebP与原图混合页序，并拒绝错序和非图片格式', () => {
  const data = manga();
  data.chapters[0].files = [
    { name: '000001.webp', size: 10 },
    { name: '000002.png', size: 20 },
    { name: '000003.jpg', size: 30 },
  ];
  expect(UploadBatchCreateReq.safeParse(data).success).toBe(true);
  data.chapters[0].files[1].name = '000004.png';
  expect(UploadBatchCreateReq.safeParse(data).success).toBe(false);
  data.chapters[0].files[1].name = '000002.json';
  expect(UploadBatchCreateReq.safeParse(data).success).toBe(false);
});
