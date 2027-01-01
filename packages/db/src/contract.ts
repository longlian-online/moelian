import type { Scalars } from '@prisma/orm-postgres/components/runtime';
import postgresStatic, { contractFromJson } from '@prisma/orm-postgres/static';

import type { Contract, Models } from './generated/prisma8/contract.d.ts';
import contractJson from './generated/prisma8/contract.json' with { type: 'json' };

export { SqlConnectionError, SqlQueryError } from '@prisma/orm-family-sql/errors';
export type { SqlExecutionPlan } from '@prisma/orm-family-sql/relational-core/plan';
export type {
  Activity,
  ActivityEndedResult,
  ActivityFinalizedResult,
  ResultType,
  Scalars,
  Shape,
} from '@prisma/orm-postgres/components/runtime';
export type { JsonValue } from '@prisma/orm-postgres/contract/types';
export type { SqlMiddleware, SqlMiddlewareContext } from '@prisma/orm-postgres/family-runtime';
export { all, and, not, optionalFilters, or } from '@prisma/orm-postgres/orm-client';
export type { CreateInput, ScalarUpdateValues } from '@prisma/orm-postgres/orm-client';
export { isStructuredError, IsolationLevel, param } from '@prisma/orm-postgres/runtime';

export type { Contract, Models };

export const contract = contractFromJson<Contract>(contractJson);
export const staticDb = postgresStatic({ contract });

const { nativeEnums } = staticDb;

export const AccountStatus = nativeEnums.public.AccountStatus.members;
export type AccountStatus = typeof nativeEnums.public.AccountStatus.Value;

export const ContentType = nativeEnums.public.ContentType.members;
export type ContentType = typeof nativeEnums.public.ContentType.Value;

export const SerialStatus = nativeEnums.public.SerialStatus.members;
export type SerialStatus = typeof nativeEnums.public.SerialStatus.Value;

export const LengthType = nativeEnums.public.LengthType.members;
export type LengthType = typeof nativeEnums.public.LengthType.Value;

export const PublishStatus = nativeEnums.public.PublishStatus.members;
export type PublishStatus = typeof nativeEnums.public.PublishStatus.Value;

export const TagKind = nativeEnums.public.TagKind.members;
export type TagKind = typeof nativeEnums.public.TagKind.Value;

export const ResourceType = nativeEnums.public.ResourceType.members;
export type ResourceType = typeof nativeEnums.public.ResourceType.Value;

export const ResourceStatus = nativeEnums.public.ResourceStatus.members;
export type ResourceStatus = typeof nativeEnums.public.ResourceStatus.Value;

export const AnalyticsGranularity = nativeEnums.public.AnalyticsGranularity.members;
export type AnalyticsGranularity = typeof nativeEnums.public.AnalyticsGranularity.Value;

export const ReaderClassificationScene = nativeEnums.public.ReaderClassificationScene.members;
export type ReaderClassificationScene = typeof nativeEnums.public.ReaderClassificationScene.Value;

export const RecommendationExclusionReason =
  nativeEnums.public.RecommendationExclusionReason.members;
export type RecommendationExclusionReason =
  typeof nativeEnums.public.RecommendationExclusionReason.Value;

export type Admin = Scalars<Models.public_Admin>;
export type AdminRefreshSession = Scalars<Models.public_AdminRefreshSession>;
export type AnalyticsEvent = Scalars<Models.public_AnalyticsEvent>;
export type AnalyticsKeywordMetric = Scalars<Models.public_AnalyticsKeywordMetric>;
export type AnalyticsWorkMetric = Scalars<Models.public_AnalyticsWorkMetric>;
export type AppConfig = Scalars<Models.public_AppConfig>;
export type Chapter = Scalars<Models.public_Chapter>;
export type Feedback = Scalars<Models.public_Feedback>;
export type MangaResourceMeta = Scalars<Models.public_MangaResourceMeta>;
export type ReaderClassificationSubmission = Scalars<Models.public_ReaderClassificationSubmission>;
export type ReaderClassificationSubmissionTag =
  Scalars<Models.public_ReaderClassificationSubmissionTag>;
export type RecommendationExclusion = Scalars<Models.public_RecommendationExclusion>;
export type RecommendationHourlyMetric = Scalars<Models.public_RecommendationHourlyMetric>;
export type Resource = Scalars<Models.public_Resource>;
export type Tag = Scalars<Models.public_Tag>;
export type User = Scalars<Models.public_User>;
export type UserReadingHistory = Scalars<Models.public_UserReadingHistory>;
export type UserSession = Scalars<Models.public_UserSession>;
export type UserShelfItem = Scalars<Models.public_UserShelfItem>;
export type Work = Scalars<Models.public_Work>;
export type WorkHourlyMetric = Scalars<Models.public_WorkHourlyMetric>;
export type WorkTag = Scalars<Models.public_WorkTag>;
