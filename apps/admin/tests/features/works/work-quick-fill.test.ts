import { describe, expect, it } from 'vitest';

import { DEFAULT_CREATE_WORK_VALUES } from '@/features/works/work-form.schema';
import type { WorkFormValues } from '@/features/works/work-form.schema';
import {
  buildWorkQuickFillExample,
  parseWorkQuickFillText,
  planWorkQuickFillApply,
  WORK_QUICK_FILL_TEMPLATE,
} from '@/features/works/work-quick-fill';
import type { QuickFillFieldKey } from '@/features/works/work-quick-fill';
import { ContentType, LengthType, SerialStatus } from '@moelian/contracts/common';

import { SAMPLE_WORK_TAGS } from './works-test-helpers';

const READY_OPTIONS = {
  tags: SAMPLE_WORK_TAGS,
  tagsReady: true,
  tagsError: false,
};

describe('work-quick-fill', () => {
  it('解析标准模板文本（含多行简介、枚举、结局与题材标签）', () => {
    const text = buildWorkQuickFillExample(SAMPLE_WORK_TAGS);
    const parsed = parseWorkQuickFillText(text, READY_OPTIONS);

    expect(parsed.isEmpty).toBe(false);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.entries.every((entry) => entry.status === 'valid')).toBe(true);

    const plan = planWorkQuickFillApply({
      parseResult: parsed,
      currentValues: DEFAULT_CREATE_WORK_VALUES,
      manuallyEditedFields: new Set(),
      conflictPolicy: 'skip',
      tags: SAMPLE_WORK_TAGS,
    });

    expect(plan.errorCount).toBe(0);
    expect(plan.conflictCount).toBe(0);
    expect(plan.patch).toEqual({
      title: '白夜回声',
      author: '星野',
      group: '白夜汉化组',
      lengthType: LengthType.Long,
      endingTagId: 10,
      genreTagIds: [1, 2],
      description:
        '一段关于海风、乐谱与夏末重逢的故事。\n两位少女在旧校舍音乐室相遇，逐渐走向彼此。',
    });
    expect(plan.unchangedCount).toBe(2);
  });

  it('兼容字段别名、半角冒号、方括号、Tab 分隔与常见枚举简写', () => {
    const text = [
      '【标题】海边电车',
      '- 原作者: 林月',
      '社团\t海风汉化',
      '分类: 小说',
      '长短篇：中',
      '状态: 完结',
      '标签：#校园 / 音乐社团、OE',
      '描述：第一段\n附注：含冒号的续行不会被截断\n\n第二段',
    ].join('\n');

    const parsed = parseWorkQuickFillText(text, READY_OPTIONS);
    expect(parsed.warnings).toEqual([]);

    const plan = planWorkQuickFillApply({
      parseResult: parsed,
      currentValues: DEFAULT_CREATE_WORK_VALUES,
      manuallyEditedFields: new Set(),
      conflictPolicy: 'skip',
      tags: SAMPLE_WORK_TAGS,
    });

    expect(plan.errorCount).toBe(0);
    expect(plan.patch).toEqual({
      title: '海边电车',
      author: '林月',
      group: '海风汉化',
      contentType: ContentType.Novel,
      lengthType: LengthType.Medium,
      serialStatus: SerialStatus.Completed,
      endingTagId: 11,
      genreTagIds: [1, 2],
      description: '第一段\n附注：含冒号的续行不会被截断\n\n第二段',
    });
    const endingEntry = parsed.entries.find((entry) => entry.field === 'endingTagId');
    expect(endingEntry?.warnings[0]).toContain('自动识别结局标签「OE」');
  });

  it('模板留空可选字段不报错，但显式留空必填字段或超长字段给出明确报错', () => {
    const partialTemplate = `${WORK_QUICK_FILL_TEMPLATE}\n`;
    const parsedBlank = parseWorkQuickFillText(partialTemplate, READY_OPTIONS);

    const titleEntry = parsedBlank.entries.find((entry) => entry.field === 'title');
    const authorEntry = parsedBlank.entries.find((entry) => entry.field === 'author');
    expect(titleEntry?.status).toBe('error');
    expect(titleEntry?.error).toBe('书名不能为空');
    expect(authorEntry?.status).toBe('error');
    expect(authorEntry?.error).toBe('作者不能为空');
    expect(parsedBlank.entries.find((entry) => entry.field === 'group')).toBeUndefined();
    expect(parsedBlank.entries.find((entry) => entry.field === 'description')).toBeUndefined();

    const longText = [
      `书名：${'甲'.repeat(65)}`,
      `作者：${'乙'.repeat(33)}`,
      `汉化组：${'丙'.repeat(33)}`,
      '作品类型：动画',
      '篇幅：超长篇',
      '连载态：停更',
      `简介：${'丁'.repeat(513)}`,
    ].join('\n');

    const parsedErrors = parseWorkQuickFillText(longText, READY_OPTIONS);
    expect(parsedErrors.entries.every((entry) => entry.status === 'error')).toBe(true);
    expect(parsedErrors.entries.find((entry) => entry.field === 'title')?.error).toContain('64');
    expect(parsedErrors.entries.find((entry) => entry.field === 'author')?.error).toContain('32');
    expect(parsedErrors.entries.find((entry) => entry.field === 'group')?.error).toContain('32');
    expect(parsedErrors.entries.find((entry) => entry.field === 'description')?.error).toContain(
      '512',
    );
    expect(parsedErrors.entries.find((entry) => entry.field === 'contentType')?.error).toContain(
      '漫画、小说',
    );
  });

  it('标签未命中、结局多选与未识别杂行给出清晰提示且不阻断其他合法字段', () => {
    const text = [
      '来自群消息的闲聊说明',
      '来源：某论坛',
      '书名：晴空之下',
      '书名：晴空之夏',
      '结局：HE、OE',
      '标签：校园、不存在的标签',
    ].join('\n');

    const parsed = parseWorkQuickFillText(text, READY_OPTIONS);
    expect(parsed.warnings).toHaveLength(3);
    expect(parsed.warnings[0]).toContain('格式无法识别');
    expect(parsed.warnings[1]).toContain('未识别字段「来源」');
    expect(parsed.warnings[2]).toContain('重复出现');

    const titleEntry = parsed.entries.find((entry) => entry.field === 'title');
    expect(titleEntry?.status).toBe('valid');
    expect(titleEntry?.displayValue).toBe('晴空之夏');

    const endingEntry = parsed.entries.find((entry) => entry.field === 'endingTagId');
    expect(endingEntry?.status).toBe('error');
    expect(endingEntry?.error).toContain('单选');

    const genreEntry = parsed.entries.find((entry) => entry.field === 'genreTagIds');
    expect(genreEntry?.status).toBe('valid');
    expect(genreEntry?.warnings[0]).toContain('不存在的标签');

    const plan = planWorkQuickFillApply({
      parseResult: parsed,
      currentValues: DEFAULT_CREATE_WORK_VALUES,
      manuallyEditedFields: new Set(),
      conflictPolicy: 'skip',
      tags: SAMPLE_WORK_TAGS,
    });
    expect(plan.errorCount).toBe(1);
    expect(plan.patch).toEqual({
      title: '晴空之夏',
      genreTagIds: [1],
    });
  });

  it('存在手动修改冲突时默认跳过不覆盖，选择强制覆盖时可写入新值', () => {
    const parsed = parseWorkQuickFillText(
      ['书名：新书名', '作者：新作者', '作品类型：小说', '篇幅：长篇', '汉化组：新汉化组'].join(
        '\n',
      ),
      READY_OPTIONS,
    );

    const currentValues: WorkFormValues = {
      ...DEFAULT_CREATE_WORK_VALUES,
      title: '手动书名',
      contentType: ContentType.Manga,
      lengthType: LengthType.Medium,
    };
    const manuallyEditedFields = new Set<QuickFillFieldKey>(['title', 'contentType', 'lengthType']);

    const skipPlan = planWorkQuickFillApply({
      parseResult: parsed,
      currentValues,
      manuallyEditedFields,
      conflictPolicy: 'skip',
      tags: SAMPLE_WORK_TAGS,
    });

    expect(skipPlan.conflictCount).toBe(3);
    expect(skipPlan.skippedCount).toBe(3);
    expect(skipPlan.appliedCount).toBe(2);
    expect(skipPlan.patch).toEqual({
      author: '新作者',
      group: '新汉化组',
    });

    const overwritePlan = planWorkQuickFillApply({
      parseResult: parsed,
      currentValues,
      manuallyEditedFields,
      conflictPolicy: 'overwrite',
      tags: SAMPLE_WORK_TAGS,
    });

    expect(overwritePlan.conflictCount).toBe(3);
    expect(overwritePlan.skippedCount).toBe(0);
    expect(overwritePlan.appliedCount).toBe(5);
    expect(overwritePlan.patch).toEqual({
      title: '新书名',
      author: '新作者',
      group: '新汉化组',
      contentType: ContentType.Novel,
      lengthType: LengthType.Long,
    });
  });

  it('标签未就绪或加载失败时仅对标签字段提示错误，其余字段正常可用', () => {
    const text = ['书名：星海', '标签：校园'].join('\n');
    const parsedError = parseWorkQuickFillText(text, {
      tags: [],
      tagsReady: false,
      tagsError: true,
    });

    expect(parsedError.entries.find((entry) => entry.field === 'title')?.status).toBe('valid');
    expect(parsedError.entries.find((entry) => entry.field === 'genreTagIds')?.error).toContain(
      '加载失败',
    );
  });

  it('空输入返回 isEmpty 为 true', () => {
    const parsed = parseWorkQuickFillText('   \n\t  ', READY_OPTIONS);
    expect(parsed).toEqual({ isEmpty: true, entries: [], warnings: [] });
  });
});
