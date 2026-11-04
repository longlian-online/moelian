# 自动数据库迁移

## 结构变更流程

1. 修改 `prisma/schema.prisma`。
2. 在开发环境生成迁移文件：

   ```sh
   pnpm exec prisma migrate dev --create-only --name describe_change
   ```

3. 审核生成的 SQL，涉及已有数据时补充回填或转换逻辑，再在开发库执行 `pnpm exec prisma migrate dev`。
4. 将 schema 和新增迁移一起提交。已经提交或执行的历史迁移保持不变。
5. PR 的 CI 在临时 PostgreSQL 中验证迁移。实际环境调用迁移容器时，自动执行尚未应用的迁移。

自动入口为 `script/migrate.sh`：先执行 `script/migration-preflight.sql`，通过后运行 `prisma migrate deploy`。
它根据 `_prisma_migrations` 执行已提交的待应用迁移，不根据 schema 自动生成差异、不检测实际结构漂移、不运行 seed。
只有修改 schema、没有生成迁移文件时，实际数据库结构不会更新。

## 自动迁移执行时机

自动迁移在更新应用前调用迁移容器执行；单纯推送代码不会连接生产数据库。
每次调用都创建一次性迁移容器，已成功执行的迁移不会重复执行；迁移失败时停止后续应用更新。
新增字段、回填数据、切换应用、删除旧字段应分阶段完成，保证迁移期间旧应用仍能使用数据库。

## 迁移容器

Dockerfile 的 `migration` target 包含 schema、迁移文件和迁移入口，独立于应用进程运行。
它仅安装 `devops/migration/` 中锁定的 Prisma CLI。
升级项目 Prisma 时，同时更新该目录的精确版本及 pnpm 锁文件；集成测试检查版本与项目实际安装的 CLI 一致。

需要单独执行迁移时，设置 `MIGRATION_IMAGE` 为本次代码对应的迁移镜像，`DATABASE_NETWORK` 为能访问目标数据库的现有 Docker 网络，
`MIGRATION_ENV_FILE` 为包含 `DATABASE_URL` 的私有配置文件路径，然后执行：

```sh
docker run --rm --network "$DATABASE_NETWORK" --env-file "$MIGRATION_ENV_FILE" "$MIGRATION_IMAGE"
```

连接地址使用容器可达的数据库主机，不使用容器内的 `localhost` 指代外部数据库。真实连接配置不提交到 Git。

## 已有数据库首次接入

先核对实际表结构和 `_prisma_migrations`（存在时），确认目标环境。
完成可恢复的全量备份，并先在生产数据的隔离副本演练，再根据实际状态选择路径：

| 数据库状态                               | 处理方式                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| 空库                                     | 执行迁移容器，依次应用全部历史迁移                                          |
| 迁移历史与结构一致，已执行全部迁移       | 迁移无操作后退出                                                            |
| 仍是旧版 Tag(label, work_id)，表为空     | 前两条迁移记录核实一致后，正常迁移                                          |
| 仍是旧版 Tag(label, work_id)，表内有数据 | 按下节修复并保留数据；自动入口会先阻止迁移                                  |
| 已有表但没有迁移记录                     | 在副本核对每条迁移对应的完整结构，再逐条 baseline；不自动猜测或全量标记成功 |
| 迁移失败、结构部分改变，或存在手工修改   | 查明已执行语句和失败原因，人工完成或恢复并核验结构，再处理迁移记录          |

`prisma migrate status` 可查看记录状态，不能证明实际结构一致。可在安全环境使用项目锁定的 CLI 比较实际结构与目标结构：

```sh
pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
```

结构比较不能验证业务数据，标签名称与作品关联等数据也必须单独核对。

## 旧标签数据修复（一次性人工操作）

历史迁移 `20260309170938_v1_1_0` 删除 `Tag.label/work_id` 并新增必填 `content`，没有转换旧数据。
自动入口遇到包含旧标签数据的库会停止，不会直接执行这条历史迁移。

只有在确认前两条迁移对应的结构完整、记录一致，且 Tag 仍为完整旧结构时，才使用
`prisma/operations/repair-legacy-tags.sql`。操作前暂停旧应用写入，保留数据库备份和迁移记录，先在副本演练。
已发生部分迁移的库会被该脚本拒绝，需要人工检查和恢复。

修复 SQL 在一个事务内：

- 将 `label` 复制为 `content`；相同名称保留最小标签 ID，不做大小写或空格归一化。
- 将所有非空 `work_id` 转为 `WorkTags` 关联，并去重相同作品与标签的组合。
- 保留无作品关联的标签，补齐新字段、枚举、约束和索引，最后删除旧字段。

旧标签 ID 如被仓库外系统引用，需在执行前评估同名标签合并的影响。
使用前节配置的迁移镜像、网络和私有连接文件执行：

```sh
docker run --rm --network "$DATABASE_NETWORK" --env-file "$MIGRATION_ENV_FILE" \
  --entrypoint pnpm "$MIGRATION_IMAGE" exec prisma db execute \
  --schema prisma/schema.prisma --file prisma/operations/repair-legacy-tags.sql
```

核对转换后标签名称、数量、作品关联集合以及完整结构。确认修复完成历史迁移的全部结果后，再人工标记该条迁移为已应用：

```sh
docker run --rm --network "$DATABASE_NETWORK" --env-file "$MIGRATION_ENV_FILE" \
  --entrypoint pnpm "$MIGRATION_IMAGE" exec prisma migrate resolve --applied 20260309170938_v1_1_0
```

`resolve` 只记录状态，不执行 SQL、不验证数据，不放入自动入口。
修复 SQL 位于 `prisma/operations/`，也不会被自动迁移扫描执行。

## 失败恢复

- 迁移失败时保留日志、数据库现状和 `_prisma_migrations` 记录。PostgreSQL 迁移文件不一定整体在事务中执行，失败不代表数据库完全未改变。
- 分析失败记录的 `logs` 与实际结构。选择完成迁移后标记 applied，或恢复结构后标记 rolled-back 再重试；不自动清除失败记录。
- 应用更新失败不会自动回滚数据库。涉及删字段或数据转换时，先确认兼容性和恢复方案，优先向前修复，必要时通过备份恢复。

## 验证

PR 的迁移作业构建迁移镜像，启动临时 PostgreSQL 16，验证空库初始化、旧空库升级、旧标签保护和修复、关联保留、失败事务回滚、重复执行及最终 schema 一致性。
同时启动实际应用镜像，通过 `/api/health` 验证容器内 Prisma Client 和查询引擎能访问迁移后的数据库。
测试检查迁移失败时不会更新应用。

真实数据库测试仅接受 `MIGRATION_TEST_DATABASE_URL` 指向的 `moelian_migration_test` 专用数据库；临时子库由测试创建和清理。
测试镜像、网络和连接配置见 `.github/workflows/pr-validation.yml` 的 `migrations` 作业。

```sh
node --test tests/migrations/verify-migrations.mjs
```
