-- 重置密码时递增版本，使此前签发的读者会话失效；已有账号从版本 0 开始。
ALTER TABLE "Reader" ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;
COMMENT ON COLUMN "Reader"."session_version" IS '读者会话版本，重置密码时原子递增';
