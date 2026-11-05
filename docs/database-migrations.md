# 手动数据库迁移

数据库迁移由管理员显式执行，与应用构建、启动和发布分离。
项目使用 PostgreSQL 和锁文件中的 Prisma CLI，不要求 Docker，也不在 EdgeOne、Cloudflare 的边缘函数中执行迁移。

## 开发与发布顺序

1. 修改 `prisma/schema.prisma`，在开发环境执行 `pnpm exec prisma migrate dev --create-only --name describe_change`。
2. 审核生成的 SQL，补充旧数据回填或转换逻辑，再在开发库执行 `pnpm exec prisma migrate dev`。
3. 将 schema、新迁移和业务代码一起提交。已经提交或应用的历史迁移保持不变。
4. CI 仅在临时数据库验证迁移，不连接真实测试库或生产库。
5. 使用待发布版本的完整代码，手动迁移测试库并验证，再备份、手动迁移生产库并发布应用。

兼容的新增表、字段和索引通常先迁移再发布应用；字段改名、类型转换和必填约束应分阶段完成。
删除旧字段或表应先让应用停止使用，并确认旧实例已经退出，再单独清理。
迁移成功但应用发布失败时，数据库变更仍保留，需保证旧应用能使用新结构。

## 环境配置

在能访问目标 PostgreSQL 的管理机安装项目指定的 Node.js（20.19.5）和 pnpm，执行 `pnpm install --frozen-lockfile`。
Prisma CLI 属于开发依赖，管理机需要安装完整依赖。
将 `script/migration.env.example` 复制为仓库根目录的 `.env.sit` 或 `.env.production`，填写对应连接。
这些私有文件由 `.gitignore`、`.dockerignore` 排除，不提交真实连接；也可存放在仓库外。

```dotenv
MIGRATION_ENV=sit
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE?schema=public"
```

`MIGRATION_ENV` 可选；填写后必须与命令的 `--env` 一致。
连接只从指定文件读取，不回退到终端的 `DATABASE_URL` 或默认 `.env`，避免误用遗留连接。
采用 Node.js dotenv 格式，不执行 Shell 代码或变量插值；密码中的特殊字符需进行 URL 编码。

## 手动命令

必须显式选择 `dev`、`sit` 或 `production`，没有默认环境。

```sh
pnpm db:status --env sit
pnpm db:migrate --env sit
pnpm db:status --env production
pnpm db:migrate --env production
```

默认读取 `.env.<环境>`；指定其他私有文件时：

```sh
pnpm db:status --env production --config-file /secure/moelian/production.env
pnpm db:migrate --env production --config-file /secure/moelian/production.env
```

Windows 同样可执行，例如 `--config-file "D:\private config\production.env"`。

- `db:status` 仅运行 `prisma migrate status`。空库、待应用或失败迁移可能返回非零退出码；它不能证明实际结构与迁移历史一致。
- `db:migrate` 先执行 `script/migration-preflight.sql`，通过后运行 `prisma migrate deploy`。检查失败则停止。
- Prisma 根据 `_prisma_migrations` 执行未应用迁移，已成功的迁移不会重复执行；不会根据 schema 生成 SQL、检测实际结构漂移或运行 seed。
- 失败保留非零退出码，不自动重试、修复或标记成功。同一环境的迁移与发布应串行安排。

## 应用部署

普通构建、Web 服务启动、平台自动发布及 `script/deploy-prod.sh` 都不执行迁移。
EdgeOne、Cloudflare 仍使用普通应用构建/部署命令；迁移由管理机手动完成。
Docker 工作流只发布应用镜像，Compose 和部署脚本只更新应用并检查健康状态。
`/api/health` 检查数据库连通性，不代表所有表结构或业务功能已验证；迁移后还应验证相关业务。
若采用预渲染，构建可能仍读取业务数据，但不会由迁移脚本变更数据库结构。

## 已有数据库首次接入

先核对真实结构和 `_prisma_migrations`（存在时），确认目标环境，完成可恢复的全量备份，并在隔离副本演练。

| 数据库状态                      | 处理方式                                                |
| ------------------------------- | ------------------------------------------------------- |
| 空库                            | 手动执行全部历史迁移                                    |
| 历史、结构一致，全部已应用      | 手动迁移无操作后退出                                    |
| 旧版 Tag(label, work_id) 为空   | 核实前两条迁移结构和记录，再手动迁移                    |
| 旧版 Tag(label, work_id) 有数据 | 前置检查阻止执行，先按下节保留数据                      |
| 已有表但缺少迁移记录            | 在副本核对完整结果，再逐条 baseline，不直接全量标记成功 |
| 结构漂移或部分迁移失败          | 人工核对结构和失败语句，完成或恢复后再处理记录          |

## 旧标签修复（单独人工操作）

历史迁移 `20260309170938_v1_1_0` 会删除 `Tag.label/work_id`，并新增无默认值的必填 `content`。
手动入口遇到有数据的旧标签表也会停止。
确认前两条迁移结构和记录一致、Tag 仍为完整旧结构，暂停旧应用写入，备份并在副本演练后，
使用数据库管理工具执行 `prisma/operations/repair-legacy-tags.sql`。
它在事务内保留标签名称、合并同名标签并转换作品关联；同名标签保留最小 ID，仓库外系统如引用标签 ID，需先评估影响。
脚本拒绝部分迁移或已经转换的结构，不会被普通迁移扫描执行。

核验完整结构、标签名称、数量和作品关联后，才将历史迁移标记为已应用。
如使用 Prisma CLI，须在专用终端显式设置并核对目标 `DATABASE_URL`，再执行：

```sh
pnpm exec prisma migrate resolve --applied 20260309170938_v1_1_0
```

该底层 CLI 不解析手动入口的 `--env` 参数。`resolve` 只写状态，不执行 SQL、不验证数据；不提供自动修复命令。

## 失败恢复

失败时保留数据库现状、日志和记录。PostgreSQL 迁移文件不一定整体在事务中执行，失败不代表数据库完全没有改变。
根据 `_prisma_migrations.logs` 和真实结构，选择人工完成后标记 applied，或恢复后标记 rolled-back 再重试，不直接清除失败记录。
应用回退不会回滚数据库；破坏性变更优先向前修复，必要时按备份恢复方案处理。

## 验证

单元测试覆盖环境选择、私有配置、终端变量隔离、连接日志脱敏、状态查询和迁移失败中止。
真实 PostgreSQL 测试覆盖只读状态、空库初始化、重复执行、旧空库升级、旧标签保护与修复、关联保留、事务回滚和最终 schema 一致性。
部署脚本测试确认应用部署不调用迁移命令。

```sh
pnpm test
# 仅接受 moelian_migration_test 专用测试库，配置见 PR 工作流。
node --test tests/migrations/verify-migrations.mjs
```
