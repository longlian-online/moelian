import { z } from 'zod';

import {
  ContentType,
  ContentTypeSchema,
  LengthType,
  LengthTypeSchema,
  SerialStatus,
  SerialStatusSchema,
} from './enums.ts';
import { IMAGE_COMPRESSION_PROFILES } from './image-compression.ts';
import { PositiveIntIdSchema } from './primitives.ts';
import type { WorkTagBadge } from './primitives.ts';
import { splitClassificationTags } from './reader-classification.ts';

export const WORK_COVER_DIMENSIONS = {
  width: IMAGE_COMPRESSION_PROFILES.workDefaultCover.maxWidth,
  height: IMAGE_COMPRESSION_PROFILES.workDefaultCover.maxHeight,
} as const;

export const WorkMetadataSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(64, '标题最多64个字符'),
  author: z.string().trim().min(1, '作者不能为空').max(32, '作者名最多32个字符'),
  description: z.string().trim().max(512, '描述最多512个字符').default(''),
  lengthType: LengthTypeSchema,
});
export type WorkMetadata = z.infer<typeof WorkMetadataSchema>;

export const workMetadata = ({
  title,
  author,
  description,
  lengthType,
}: WorkMetadata): WorkMetadata => ({ title, author, description, lengthType });

export const areWorkMetadataEqual = (a: WorkMetadata, b: WorkMetadata) =>
  a.title === b.title &&
  a.author === b.author &&
  a.description === b.description &&
  a.lengthType === b.lengthType;

export const WorkGroupSchema = z
  .string()
  .trim()
  .max(32, '汉化组名最多32个字符')
  .transform((value) => value || null)
  .nullable()
  .default(null);

export const WorkTagIdsSchema = z
  .array(PositiveIntIdSchema)
  .max(50, '标签最多选择50个')
  .transform((ids) => [...new Set(ids)]);

export const WorkEntrySchema = WorkMetadataSchema.extend({
  contentType: ContentTypeSchema,
  group: WorkGroupSchema,
  serialStatus: SerialStatusSchema,
  tagIds: WorkTagIdsSchema,
});
export interface WorkFormValues extends WorkMetadata {
  contentType: ContentType;
  serialStatus: SerialStatus;
  group: string;
  genreTagIds: Array<number>;
  endingTagId: number | null;
}

export const DEFAULT_CREATE_WORK_VALUES: WorkFormValues = {
  title: '',
  contentType: ContentType.Manga,
  lengthType: LengthType.Short,
  serialStatus: SerialStatus.Serializing,
  author: '',
  group: '',
  description: '',
  genreTagIds: [],
  endingTagId: null,
};

export const assembleWorkTagIds = (
  genreTagIds: Array<number>,
  endingTagId: number | null,
): Array<number> => {
  const combined = endingTagId !== null ? [...genreTagIds, endingTagId] : [...genreTagIds];
  return [...new Set(combined)];
};

export const splitWorkTagsToForm = (
  tags: Array<WorkTagBadge>,
): {
  genreTagIds: Array<number>;
  endingTagId: number | null;
} => {
  const { genreTags, endingTags } = splitClassificationTags(tags);
  return {
    genreTagIds: genreTags.map((tag) => tag.id),
    endingTagId: endingTags[0]?.id ?? null,
  };
};

export const workDetailToFormValues = (
  work: WorkMetadata & {
    contentType: ContentType;
    serialStatus: SerialStatus;
    group: string | null;
    tags: Array<WorkTagBadge>;
  },
): WorkFormValues => {
  const { genreTagIds, endingTagId } = splitWorkTagsToForm(work.tags);
  return {
    ...workMetadata(work),
    contentType: work.contentType,
    serialStatus: work.serialStatus,
    group: work.group ?? '',
    genreTagIds,
    endingTagId,
  };
};

export const areIdListsEqual = (a: Array<number>, b: Array<number>): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = a.toSorted((left, right) => left - right);
  const sortedB = b.toSorted((left, right) => left - right);
  return sortedA.every((value, index) => value === sortedB[index]);
};

export const areWorkFormValuesEqual = (a: WorkFormValues, b: WorkFormValues): boolean =>
  areWorkMetadataEqual(a, b) &&
  a.contentType === b.contentType &&
  a.serialStatus === b.serialStatus &&
  a.group === b.group &&
  a.endingTagId === b.endingTagId &&
  areIdListsEqual(a.genreTagIds, b.genreTagIds);

export const buildBaseWorkPayload = (values: WorkFormValues) => ({
  ...workMetadata(values),
  contentType: values.contentType,
  serialStatus: values.serialStatus,
  group: values.group,
  tagIds: assembleWorkTagIds(values.genreTagIds, values.endingTagId),
});

export const CONTENT_TYPE_LABELS: Readonly<Record<ContentType, string>> = {
  [ContentType.Manga]: '漫画',
  [ContentType.Novel]: '小说',
};

export const CONTENT_TYPE_OPTIONS = ContentTypeSchema.options.map((value) => ({
  value,
  label: CONTENT_TYPE_LABELS[value],
}));

export const LENGTH_TYPE_LABELS: Readonly<Record<LengthType, string>> = {
  [LengthType.Short]: '短篇',
  [LengthType.Medium]: '中篇',
  [LengthType.Long]: '长篇',
};

export const LENGTH_TYPE_OPTIONS = LengthTypeSchema.options.map((value) => ({
  value,
  label: LENGTH_TYPE_LABELS[value],
}));

export const SERIAL_STATUS_LABELS: Readonly<Record<SerialStatus, string>> = {
  [SerialStatus.Serializing]: '连载中',
  [SerialStatus.Completed]: '已完结',
};

export const SERIAL_STATUS_OPTIONS = SerialStatusSchema.options.map((value) => ({
  value,
  label: SERIAL_STATUS_LABELS[value],
}));

export const WORK_TITLE_MAX_LENGTH = WorkEntrySchema.shape.title.maxLength ?? 64;
export const WORK_AUTHOR_MAX_LENGTH = WorkEntrySchema.shape.author.maxLength ?? 32;
export const WORK_GROUP_MAX_LENGTH =
  WorkEntrySchema.shape.group.unwrap().unwrap().in.maxLength ?? 32;
export const WORK_DESCRIPTION_MAX_LENGTH =
  WorkEntrySchema.shape.description.unwrap().maxLength ?? 512;

export const SUBMISSION_STATUS_LABELS = {
  Editing: '编辑中',
  Pending: '待审核',
} as const;
