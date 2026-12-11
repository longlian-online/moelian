import { revalidateLogic, useForm } from '@tanstack/react-form';

import { validateWorkFormValues } from '../work-form.schema';
import type { WorkFormMode, WorkFormValues } from '../work-form.schema';

interface UseWorkFormOptions {
  defaultValues: WorkFormValues;
  mode: WorkFormMode;
  onSubmit: (values: WorkFormValues) => Promise<void> | void;
}

export const useWorkForm = ({ defaultValues, mode, onSubmit }: UseWorkFormOptions) =>
  useForm({
    defaultValues,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }) => validateWorkFormValues(value, mode),
    },
    onSubmit: async ({ value }) => {
      await onSubmit(value);
    },
  });

export type WorkFormApi = ReturnType<typeof useWorkForm>;
