export interface WasmWorkerProbeResult {
  readonly entryCount: number;
  readonly extractedName: string;
  readonly extractedText: string;
  readonly webpByteLength: number;
  readonly webpHeaderValid: boolean;
}

export interface ProcessorWorkerProbeApi {
  readonly probeZipAndWebp: (zipBlob: Blob) => Promise<WasmWorkerProbeResult>;
}
