import type { GlobalFormValidationError } from '@tanstack/react-form';

import { AdminWorkCreateBodySchema, AdminWorkUpdateBodySchema } from '@moelian/contracts/admin';
import type { AdminWorkCreateBody, AdminWorkUpdateBody } from '@moelian/contracts/admin';
import { buildBaseWorkPayload } from '@moelian/contracts/common';
import type { WorkFormValues } from '@moelian/contracts/common';

export {
  DEFAULT_CREATE_WORK_VALUES,
  assembleWorkTagIds,
  splitWorkTagsToForm,
  workDetailToFormValues,
  areWorkFormValuesEqual,
  WORK_TITLE_MAX_LENGTH,
  WORK_AUTHOR_MAX_LENGTH,
  WORK_GROUP_MAX_LENGTH,
  WORK_DESCRIPTION_MAX_LENGTH,
} from '@moelian/contracts/common';
export type { WorkFormValues } from '@moelian/contracts/common';
export type WorkFormMode = 'create' | 'update';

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
