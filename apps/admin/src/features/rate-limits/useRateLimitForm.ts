import { revalidateLogic, useForm } from '@tanstack/react-form';

import { validateRateLimitFormValues } from './rate-limit-form';
import type { RateLimitFormValues } from './rate-limit-form';

export interface UseRateLimitFormOptions {
  defaultValues: RateLimitFormValues;
  onSubmit: (values: RateLimitFormValues) => Promise<void> | void;
}

export const useRateLimitForm = ({ defaultValues, onSubmit }: UseRateLimitFormOptions) =>
  useForm({
    defaultValues,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }) => validateRateLimitFormValues(value),
    },
    onSubmit: async ({ value }) => {
      await onSubmit(value);
    },
  });

export type RateLimitFormApi = ReturnType<typeof useRateLimitForm>;
