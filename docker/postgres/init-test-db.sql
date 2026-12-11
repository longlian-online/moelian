-- apps/api 后端集成测试专用隔离库。
SELECT 'CREATE DATABASE moelian_api_test'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_database
  WHERE datname = 'moelian_api_test'
)\gexec
