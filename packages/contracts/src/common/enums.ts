import { z } from 'zod';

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

export const Status = {
  Disable: 'Disable',
  Enable: 'Enable',
} as const;
export type Status = (typeof Status)[keyof typeof Status];
export const StatusSchema = z.enum(Status);

export const Role = {
  Normal: 'Normal',
  SuperAdmin: 'SuperAdmin',
} as const;
export type Role = (typeof Role)[keyof typeof Role];
export const RoleSchema = z.enum(Role);

export const ResourceType = {
  Avatar: 'Avatar',
  Cover: 'Cover',
  Manga: 'Manga',
  Novel: 'Novel',
  ExtractManga: 'ExtractManga',
  ExtractNovel: 'ExtractNovel',
} as const;
export type ResourceType = (typeof ResourceType)[keyof typeof ResourceType];
export const ResourceTypeSchema = z.enum(ResourceType);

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
  Expired: 'Expired',
} as const;
export type UploadBatchStatus = (typeof UploadBatchStatus)[keyof typeof UploadBatchStatus];
export const UploadBatchStatusSchema = z.enum(UploadBatchStatus);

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
  id: 'id',
  title: 'title',
  contentType: 'contentType',
  author: 'author',
  bound: 'bound',
} as const;
export type AdminWorkSortKey = (typeof AdminWorkSortKey)[keyof typeof AdminWorkSortKey];
export const AdminWorkSortKeySchema = z.enum(AdminWorkSortKey);
