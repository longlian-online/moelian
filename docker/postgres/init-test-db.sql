-- 创建上传批次集成测试专用隔离库（与 tests/integration/upload-batches.spec.ts 白名单保持一致）。
SELECT 'CREATE DATABASE moelian_upload_test'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_database
  WHERE datname = 'moelian_upload_test'
)\gexec

-- 反馈与限流集成测试使用与开发库隔离的数据库。
SELECT 'CREATE DATABASE moelian_feedback_test'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_database
  WHERE datname = 'moelian_feedback_test'
)\gexec

-- apps/api 后端集成测试专用隔离库（与 apps/main 集成测试隔离，避免互相清表）。
SELECT 'CREATE DATABASE moelian_api_test'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_database
  WHERE datname = 'moelian_api_test'
)\gexec
