import { revalidateLogic, useForm } from '@tanstack/react-form';

import { validateRecommendationFormValues } from './recommendation-form';
import type { RecommendationFormValues } from './recommendation-form';

export interface UseRecommendationFormOptions {
  defaultValues: RecommendationFormValues;
  onSubmit: (values: RecommendationFormValues) => Promise<void> | void;
}

export const useRecommendationForm = ({ defaultValues, onSubmit }: UseRecommendationFormOptions) =>
  useForm({
    defaultValues,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }) => validateRecommendationFormValues(value),
    },
    onSubmit: async ({ value }) => {
      await onSubmit(value);
    },
  });

export type RecommendationFormApi = ReturnType<typeof useRecommendationForm>;
