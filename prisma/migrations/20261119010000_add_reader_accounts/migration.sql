-- 独立读者账号表；
CREATE TABLE "Reader" (
    "id" SERIAL NOT NULL, -- 编号
    "email" TEXT NOT NULL, -- 邮箱
    "username" TEXT NOT NULL, -- 用户名
    "password" TEXT NOT NULL, -- 密码
    "status" "Status" NOT NULL DEFAULT 'Enable', -- 账号是否正常
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 注册时间
    "updated_at" TIMESTAMP(3), -- 最后一次修改用户数据的时间
    "deleted_at" TIMESTAMP(3), -- 去除账号的时间
    "last_login" TIMESTAMP(3), -- 最后登录时间
    CONSTRAINT "Reader_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Reader_email_key" ON "Reader"("email");
CREATE UNIQUE INDEX "Reader_username_key" ON "Reader"("username");

COMMENT ON COLUMN "Reader"."id" IS '读者编号，自动生成';
COMMENT ON COLUMN "Reader"."email" IS '注册邮箱，只在读者表内唯一';
COMMENT ON COLUMN "Reader"."username" IS '读者用户名，只在读者表内唯一';
COMMENT ON COLUMN "Reader"."password" IS '密码哈希，不保存明文密码';
COMMENT ON COLUMN "Reader"."status" IS '账号状态，默认启用';
COMMENT ON COLUMN "Reader"."created_at" IS '账号创建时间';
COMMENT ON COLUMN "Reader"."updated_at" IS '最近修改时间';
COMMENT ON COLUMN "Reader"."deleted_at" IS '软删除时间，NULL 表示未删除';
COMMENT ON COLUMN "Reader"."last_login" IS '最后登录时间';
