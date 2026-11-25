-- 创建上传批次集成测试专用隔离库（与 tests/integration/upload-batches.spec.ts 白名单保持一致）。
SELECT 'CREATE DATABASE moelian_upload_test'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_database
  WHERE datname = 'moelian_upload_test'
)\gexec
