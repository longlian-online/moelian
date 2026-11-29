// 保留原日志预加载入口，避免已有启动脚本失效。
export {
  initializeTelemetry as initializeLogs,
  shutdownTelemetry as shutdownLogs,
} from './telemetry.mjs';
