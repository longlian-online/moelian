import type {
  ObjectStoragePort,
  StorageDirectoryObject,
  StorageObjectHead,
  StoragePutBody,
} from '@moelian/upload-engine/server';

export abstract class ObjectStorageService implements ObjectStoragePort {
  abstract getPresignedUploadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  abstract getPresignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  abstract getPublicReadUrl(key: string): string;
  abstract headObject(key: string): Promise<StorageObjectHead | null>;
  abstract putObject(key: string, body: StoragePutBody, contentType: string): Promise<void>;
  abstract listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>>;
  abstract readBytesObject(key: string, maxBytes: number): Promise<Buffer | null>;
  abstract readTextObject(key: string, maxBytes: number): Promise<string | null>;
  abstract copyObject(sourceKey: string, destinationKey: string): Promise<void>;
  abstract deleteObject(key: string): Promise<void>;
  abstract deleteObjects(keys: Array<string>): Promise<void>;
}
