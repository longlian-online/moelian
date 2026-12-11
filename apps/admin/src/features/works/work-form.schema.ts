import type { GlobalFormValidationError } from '@tanstack/react-form';

import { AdminWorkCreateBodySchema, AdminWorkUpdateBodySchema } from '@moelian/contracts/admin';
import type {
  AdminWorkCreateBody,
  AdminWorkDetail,
  AdminWorkUpdateBody,
} from '@moelian/contracts/admin';
import {
  ContentType,
  LengthType,
  SerialStatus,
  splitClassificationTags,
} from '@moelian/contracts/common';
import type { WorkTagBadge } from '@moelian/contracts/common';

export type WorkFormMode = 'create' | 'update';

export interface WorkFormValues {
  title: string;
  contentType: ContentType;
  lengthType: LengthType;
  serialStatus: SerialStatus;
  author: string;
  group: string;
  description: string;
  genreTagIds: Array<number>;
  endingTagId: number | null;
}

export const WORK_TITLE_MAX_LENGTH = AdminWorkCreateBodySchema.shape.title.maxLength ?? 64;
export const WORK_AUTHOR_MAX_LENGTH = AdminWorkCreateBodySchema.shape.author.maxLength ?? 32;
export const WORK_GROUP_MAX_LENGTH =
  AdminWorkCreateBodySchema.shape.group.unwrap().unwrap().in.maxLength ?? 32;
export const WORK_DESCRIPTION_MAX_LENGTH =
  AdminWorkCreateBodySchema.shape.description.unwrap().maxLength ?? 512;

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

export const workDetailToFormValues = (work: AdminWorkDetail): WorkFormValues => {
  const { genreTagIds, endingTagId } = splitWorkTagsToForm(work.tags);
  return {
    title: work.title,
    contentType: work.contentType,
    lengthType: work.lengthType,
    serialStatus: work.serialStatus,
    author: work.author,
    group: work.group ?? '',
    description: work.description,
    genreTagIds,
    endingTagId,
  };
};

const areIdListsEqual = (a: Array<number>, b: Array<number>): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = a.toSorted((left, right) => left - right);
  const sortedB = b.toSorted((left, right) => left - right);
  return sortedA.every((value, index) => value === sortedB[index]);
};

export const areWorkFormValuesEqual = (a: WorkFormValues, b: WorkFormValues): boolean =>
  a.title === b.title &&
  a.contentType === b.contentType &&
  a.lengthType === b.lengthType &&
  a.serialStatus === b.serialStatus &&
  a.author === b.author &&
  a.group === b.group &&
  a.description === b.description &&
  a.endingTagId === b.endingTagId &&
  areIdListsEqual(a.genreTagIds, b.genreTagIds);

const buildBaseWorkPayload = (values: WorkFormValues) => ({
  title: values.title,
  contentType: values.contentType,
  lengthType: values.lengthType,
  serialStatus: values.serialStatus,
  author: values.author,
  group: values.group,
  description: values.description,
  tagIds: assembleWorkTagIds(values.genreTagIds, values.endingTagId),
});

export const toWorkCreateBody = (
  values: WorkFormValues,
  coverId?: number | null,
): AdminWorkCreateBody =>
  AdminWorkCreateBodySchema.parse({
    ...buildBaseWorkPayload(values),
    coverId: coverId ?? undefined,
  });

export const toWorkUpdateBody = (
  values: WorkFormValues,
  coverId: number | null,
): AdminWorkUpdateBody =>
  AdminWorkUpdateBodySchema.parse({
    ...buildBaseWorkPayload(values),
    coverId,
  });

const DIRECT_WORK_FORM_FIELDS = [
  'title',
  'contentType',
  'lengthType',
  'serialStatus',
  'author',
  'group',
  'description',
] as const satisfies ReadonlyArray<keyof WorkFormValues>;

type DirectWorkFormFieldKey = (typeof DIRECT_WORK_FORM_FIELDS)[number];

const DIRECT_FIELD_KEY_SET: ReadonlySet<string> = new Set(DIRECT_WORK_FORM_FIELDS);

const isDirectWorkFormFieldKey = (key: unknown): key is DirectWorkFormFieldKey =>
  typeof key === 'string' && DIRECT_FIELD_KEY_SET.has(key);

export const validateWorkFormValues = (
  values: WorkFormValues,
  mode: WorkFormMode,
): GlobalFormValidationError<WorkFormValues> | undefined => {
  const payload = {
    ...buildBaseWorkPayload(values),
    coverId: null,
  };

  const parsed =
    mode === 'create'
      ? AdminWorkCreateBodySchema.safeParse(payload)
      : AdminWorkUpdateBodySchema.safeParse(payload);

  if (parsed.success) {
    return undefined;
  }

  const fields: Partial<Record<keyof WorkFormValues, string>> = {};
  let formError: string | undefined;

  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if (isDirectWorkFormFieldKey(key)) {
      fields[key] ??= issue.message;
    } else if (key === 'tagIds') {
      fields.genreTagIds ??= issue.message;
    } else {
      formError ??= issue.message;
    }
  }

  return {
    ...(formError !== undefined ? { form: formError } : {}),
    fields,
  };
};

export const resolveFirstFormError = (errors: Array<unknown>): string | null => {
  for (const item of errors) {
    if (typeof item === 'string' && item.trim().length > 0) {
      return item;
    }
  }
  return null;
};
