SET LOCAL lock_timeout = '10s';

DROP INDEX IF EXISTS "User_username_active_key";
ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_username_normalized";
ALTER TABLE "User" DROP COLUMN "username";
