export const UPLOAD_ENGINE_PACKAGE_NAME = '@moelian/upload-engine';

// 含 Slice 3 即将接入的 jpeg/png 编解码子路径，放在零依赖 /core 真源供构建器 Node 配置安全消费
export const UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE: ReadonlyArray<string> = [
  '@jsquash/webp',
  '@jsquash/webp/encode',
  '@jsquash/webp/decode',
  '@jsquash/jpeg',
  '@jsquash/jpeg/decode',
  '@jsquash/png',
  '@jsquash/png/decode',
];

export interface UploadEngineEntryInfo {
  readonly packageName: string;
  readonly entry: 'core' | 'client' | 'server';
}

export const getUploadEngineCoreInfo = (): UploadEngineEntryInfo => ({
  packageName: UPLOAD_ENGINE_PACKAGE_NAME,
  entry: 'core',
});
