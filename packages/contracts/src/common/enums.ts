import { z } from 'zod';

export const AccountStatus = {
  Active: 'Active',
  Disabled: 'Disabled',
} as const;
export type AccountStatus = (typeof AccountStatus)[keyof typeof AccountStatus];
export const AccountStatusSchema = z.enum(AccountStatus);

export const ContentType = {
  Manga: 'Manga',
  Novel: 'Novel',
} as const;
export type ContentType = (typeof ContentType)[keyof typeof ContentType];
export const ContentTypeSchema = z.enum(ContentType);

export const LengthType = {
  Short: 'Short',
  Medium: 'Medium',
  Long: 'Long',
} as const;
export type LengthType = (typeof LengthType)[keyof typeof LengthType];
export const LengthTypeSchema = z.enum(LengthType);

export const SerialStatus = {
  Serializing: 'Serializing',
  Completed: 'Completed',
} as const;
export type SerialStatus = (typeof SerialStatus)[keyof typeof SerialStatus];
export const SerialStatusSchema = z.enum(SerialStatus);

export const PublishStatus = {
  Draft: 'Draft',
  Published: 'Published',
} as const;
export type PublishStatus = (typeof PublishStatus)[keyof typeof PublishStatus];
export const PublishStatusSchema = z.enum(PublishStatus);

export const TagKind = {
  Genre: 'Genre',
  Ending: 'Ending',
} as const;
export type TagKind = (typeof TagKind)[keyof typeof TagKind];
export const TagKindSchema = z.enum(TagKind);

export const ResourceType = {
  Avatar: 'Avatar',
  Cover: 'Cover',
  ExtractManga: 'ExtractManga',
  ExtractNovel: 'ExtractNovel',
} as const;
export type ResourceType = (typeof ResourceType)[keyof typeof ResourceType];
export const ResourceTypeSchema = z.enum(ResourceType);

export const AdminResourceUploadType = {
  Avatar: ResourceType.Avatar,
  Cover: ResourceType.Cover,
} as const;
export type AdminResourceUploadType =
  (typeof AdminResourceUploadType)[keyof typeof AdminResourceUploadType];
export const AdminResourceUploadTypeSchema = z.enum(AdminResourceUploadType);

export const ResourceStatus = {
  Pending: 'Pending',
  Active: 'Active',
} as const;
export type ResourceStatus = (typeof ResourceStatus)[keyof typeof ResourceStatus];
export const ResourceStatusSchema = z.enum(ResourceStatus);

export const ReaderClassificationScene = {
  FirstChapter: 'FirstChapter',
  SerialLatestChapter: 'SerialLatestChapter',
  CompletedLastChapter: 'CompletedLastChapter',
} as const;
export type ReaderClassificationScene =
  (typeof ReaderClassificationScene)[keyof typeof ReaderClassificationScene];
export const ReaderClassificationSceneSchema = z.enum(ReaderClassificationScene);

export const UploadBatchStatus = {
  Pending: 'Pending',
  Completed: 'Completed',
  Cancelled: 'Cancelled',
  Expired: 'Expired',
} as const;
export type UploadBatchStatus = (typeof UploadBatchStatus)[keyof typeof UploadBatchStatus];
export const UploadBatchStatusSchema = z.enum(UploadBatchStatus);

export const StagingUnitStatus = {
  Uploading: 'Uploading',
  Ready: 'Ready',
  Promoted: 'Promoted',
  Discarded: 'Discarded',
  Expired: 'Expired',
} as const;
export type StagingUnitStatus = (typeof StagingUnitStatus)[keyof typeof StagingUnitStatus];
export const StagingUnitStatusSchema = z.enum(StagingUnitStatus);

export const SortOrder = {
  asc: 'asc',
  desc: 'desc',
} as const;
export type SortOrder = (typeof SortOrder)[keyof typeof SortOrder];
export const SortOrderSchema = z.enum(SortOrder);

export const TagMatchMode = {
  ANY: 'ANY',
  ALL: 'ALL',
} as const;
export type TagMatchMode = (typeof TagMatchMode)[keyof typeof TagMatchMode];
export const TagMatchModeSchema = z.enum(TagMatchMode);

export const PublicWorkSort = {
  UPDATE: 'UPDATE',
  PUBLISH: 'PUBLISH',
} as const;
export type PublicWorkSort = (typeof PublicWorkSort)[keyof typeof PublicWorkSort];
export const PublicWorkSortSchema = z.enum(PublicWorkSort);

export const AdminWorkSortKey = {
  createdAt: 'createdAt',
  lastChapterPublishedAt: 'lastChapterPublishedAt',
  updatedAt: 'updatedAt',
  title: 'title',
  viewCount: 'viewCount',
  chapterViewCount: 'chapterViewCount',
  bound: 'bound',
} as const;
export type AdminWorkSortKey = (typeof AdminWorkSortKey)[keyof typeof AdminWorkSortKey];
export const AdminWorkSortKeySchema = z.enum(AdminWorkSortKey);
