#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
    echo "Usage: sh script/deploy-prod.sh X.Y.Z /absolute/path/production.env" >&2
    exit 1
fi
# 禁用浮动标签和任意参数，固定应用发布版本。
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

# 数据库迁移由管理员另行执行，此入口仅更新应用。
compose pull app
if ! compose up -d --no-deps --wait --wait-timeout 120 app; then
    echo "应用健康检查失败，请检查应用日志和数据库结构是否已完成手动迁移。" >&2
    exit 1
fi
echo "Moelian $MOELIAN_VERSION deployed and healthy."
