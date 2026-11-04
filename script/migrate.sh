#!/bin/sh
set -eu
cd /app
: "${DATABASE_URL:?DATABASE_URL is required}"

# 历史迁移会删除旧标签。先阻止数据丢失，由运维审核并保留数据后接入迁移历史。
pnpm exec prisma db execute --schema prisma/schema.prisma --file script/migration-preflight.sql
exec pnpm exec prisma migrate deploy --schema prisma/schema.prisma
