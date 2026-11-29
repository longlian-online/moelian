import type { Meter, Tracer } from '@opentelemetry/api';
import type { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import type { NodeSDK } from '@opentelemetry/sdk-node';

export interface TelemetryState {
  sdk?: NodeSDK;
  instrumentations?: Array<{ disable(): void }>;
  tracesEnabled?: boolean;
  metricsEnabled?: boolean;
  tracer?: Tracer;
  meter?: Meter;
  flushables?: Array<{ forceFlush(): Promise<void> }>;
  shutdown?: Promise<void>;
}

export declare function createHttpInstrumentation(): HttpInstrumentation;
export declare function initializeTelemetry(): TelemetryState;
export declare function flushTelemetry(): Promise<void>;
export declare function shutdownTelemetry(): Promise<void>;
