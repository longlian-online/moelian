#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
    echo "Usage: sh script/deploy-prod.sh X.Y.Z /absolute/path/production.env" >&2
    exit 1
fi
# 禁用浮动标签和任意参数，应用与迁移始终锁定同一正式版本。
if ! printf '%s\n' "$1" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'; then
    echo "Version must be an exact X.Y.Z release (without v)." >&2
    exit 1
fi
MOELIAN_VERSION=$1
MOELIAN_ENV_FILE=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
export MOELIAN_VERSION MOELIAN_ENV_FILE
test -f "$MOELIAN_ENV_FILE"
REPO_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

# 同一工作区禁止并发发布；其他发布入口也必须串行使用同一项目。
LOCK_DIR="$REPO_DIR/.deploy-prod.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "Another deployment is running (or stale lock: $LOCK_DIR)." >&2
    exit 1
fi
trap 'rmdir "$LOCK_DIR"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose() {
    docker compose --project-name moelian --env-file "$MOELIAN_ENV_FILE" -f "$REPO_DIR/devops/compose.prod.yml" "$@"
}

# 拉取失败、迁移失败均在更新应用之前退出；每次部署创建新的迁移容器。
compose pull migrate app
compose run --rm --no-deps migrate
# 已由上一行确认迁移成功，不复用 depends_on 中可能属于旧版本的退出状态。
if ! compose up -d --no-deps --wait --wait-timeout 120 app; then
    echo "Application health check failed. Inspect app logs; database changes are not automatically rolled back." >&2
    exit 1
fi
echo "Moelian $MOELIAN_VERSION deployed and healthy."
