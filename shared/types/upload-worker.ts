export type ImportContentType = 'Manga' | 'Novel';
export interface ImportSource {
  name: string;
  file: File;
}
export interface ProcessedImportFile {
  sourceName: string;
  blob: Blob;
  hash: string;
  sourceHash: string;
  error?: string;
  original?: boolean;
  originalSize?: number;
}
export interface PreparedImportChapter {
  clientId: string;
  title: string;
  sourceName: string;
  sourceHash: string;
  files: Array<ProcessedImportFile>;
  error?: string;
  uploadError?: string;
  completed?: boolean;
  chapterId?: number;
}
export type WorkerRequest =
  | { type: 'manga'; sources: Array<ImportSource>; originalSources?: Array<string> }
  | { type: 'novel'; sources: Array<ImportSource> };
export type WorkerResponse =
  | { type: 'progress'; message: string; done: number; total: number }
  | { type: 'manga-item'; file: ProcessedImportFile }
  | {
      type: 'novel-item';
      sourceName: string;
      sourceHash: string;
      html: string;
      images: Array<{ name: string; blob: Blob }>;
      error?: string;
    }
  | { type: 'done' }
  | { type: 'error'; message: string };
