import type { GlobalFormValidationError } from '@tanstack/react-form';

import {
  AdminRecommendationConfigUpdateBodySchema,
  RECOMMENDATION_CONFIG_NOTE_MAX_LENGTH,
} from '@moelian/contracts/admin';
import type { AdminRecommendationConfigUpdateBody } from '@moelian/contracts/admin';
import type { RecommendationConfig } from '@moelian/contracts/common';

export const RECOMMENDATION_CONFIG_FORM_ID = 'recommendation-config-form';
export const RECOMMENDATION_NOTE_MAX_LENGTH = RECOMMENDATION_CONFIG_NOTE_MAX_LENGTH;

export interface RecommendationFormValues {
  latestWeight: number;
  hotWeight: number;
  backlogResetThreshold: number;
  candidateMultiplier: number;
  shortTermDedupTtlSec: number;
  hotWindowDays: number;
  hotHalfLifeDays: number;
  hotMaxRankSize: number;
  weightDetailView: number;
  weightChapterView: number;
  weightChapterCompletion: number;
  weightFavorite: number;
  note: string;
}

export const configToRecommendationFormValues = (
  config: RecommendationConfig,
  note = '',
): RecommendationFormValues => ({
  latestWeight: config.weights.latest,
  hotWeight: config.weights.hot,
  backlogResetThreshold: config.latest.backlogResetThreshold,
  candidateMultiplier: config.recall.candidateMultiplier,
  shortTermDedupTtlSec: config.recall.shortTermDedupTtlSec,
  hotWindowDays: config.hot.windowDays,
  hotHalfLifeDays: config.hot.halfLifeDays,
  hotMaxRankSize: config.hot.maxRankSize,
  weightDetailView: config.hot.weights.detailView,
  weightChapterView: config.hot.weights.chapterView,
  weightChapterCompletion: config.hot.weights.chapterCompletion,
  weightFavorite: config.hot.weights.favorite,
  note,
});

export const toRecommendationConfig = (values: RecommendationFormValues): RecommendationConfig => ({
  schemaVersion: 1,
  weights: {
    latest: values.latestWeight,
    hot: values.hotWeight,
  },
  latest: {
    backlogResetThreshold: values.backlogResetThreshold,
  },
  hot: {
    windowDays: values.hotWindowDays,
    halfLifeDays: values.hotHalfLifeDays,
    maxRankSize: values.hotMaxRankSize,
    weights: {
      detailView: values.weightDetailView,
      chapterView: values.weightChapterView,
      chapterCompletion: values.weightChapterCompletion,
      favorite: values.weightFavorite,
    },
  },
  recall: {
    candidateMultiplier: values.candidateMultiplier,
    shortTermDedupTtlSec: values.shortTermDedupTtlSec,
  },
});

export const toRecommendationUpdateBody = (
  values: RecommendationFormValues,
): AdminRecommendationConfigUpdateBody =>
  AdminRecommendationConfigUpdateBodySchema.parse({
    config: toRecommendationConfig(values),
    note: values.note,
  });

export const areRecommendationConfigsEqual = (
  a: RecommendationConfig,
  b: RecommendationConfig,
): boolean =>
  a.weights.latest === b.weights.latest &&
  a.weights.hot === b.weights.hot &&
  a.latest.backlogResetThreshold === b.latest.backlogResetThreshold &&
  a.recall.candidateMultiplier === b.recall.candidateMultiplier &&
  a.recall.shortTermDedupTtlSec === b.recall.shortTermDedupTtlSec &&
  a.hot.windowDays === b.hot.windowDays &&
  a.hot.halfLifeDays === b.hot.halfLifeDays &&
  a.hot.maxRankSize === b.hot.maxRankSize &&
  a.hot.weights.detailView === b.hot.weights.detailView &&
  a.hot.weights.chapterView === b.hot.weights.chapterView &&
  a.hot.weights.chapterCompletion === b.hot.weights.chapterCompletion &&
  a.hot.weights.favorite === b.hot.weights.favorite;

const ISSUE_PATH_TO_FIELD_MAP: Readonly<Record<string, keyof RecommendationFormValues>> = {
  note: 'note',
  'config.weights.latest': 'latestWeight',
  'config.weights.hot': 'hotWeight',
  'config.latest.backlogResetThreshold': 'backlogResetThreshold',
  'config.recall.candidateMultiplier': 'candidateMultiplier',
  'config.recall.shortTermDedupTtlSec': 'shortTermDedupTtlSec',
  'config.hot.windowDays': 'hotWindowDays',
  'config.hot.halfLifeDays': 'hotHalfLifeDays',
  'config.hot.maxRankSize': 'hotMaxRankSize',
  'config.hot.weights.detailView': 'weightDetailView',
  'config.hot.weights.chapterView': 'weightChapterView',
  'config.hot.weights.chapterCompletion': 'weightChapterCompletion',
  'config.hot.weights.favorite': 'weightFavorite',
};

export const validateRecommendationFormValues = (
  values: RecommendationFormValues,
): GlobalFormValidationError<RecommendationFormValues> | undefined => {
  const parsed = AdminRecommendationConfigUpdateBodySchema.safeParse({
    config: toRecommendationConfig(values),
    note: values.note,
  });
  if (parsed.success) {
    return undefined;
  }

  const fields: Partial<Record<keyof RecommendationFormValues, string>> = {};
  let formError: string | undefined;

  for (const issue of parsed.error.issues) {
    const joinedPath = issue.path.map(String).join('.');
    const mappedField = ISSUE_PATH_TO_FIELD_MAP[joinedPath];
    if (mappedField !== undefined) {
      fields[mappedField] ??= issue.message;
    } else {
      formError ??= issue.message;
    }
  }

  return {
    ...(formError !== undefined ? { form: formError } : {}),
    fields,
  };
};

export const resolveFirstFieldError = (errors: ReadonlyArray<unknown>): string | null => {
  for (const entry of errors) {
    if (typeof entry === 'string' && entry.trim().length > 0) {
      return entry;
    }
  }
  return null;
};
