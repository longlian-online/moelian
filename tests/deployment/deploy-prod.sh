#!/bin/sh
set -eu
REPO_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
TEST_DIR=$(mktemp -d)
trap 'rm -rf "$TEST_DIR"' EXIT
mkdir -p "$TEST_DIR/script" "$TEST_DIR/bin"
cp "$REPO_DIR/script/deploy-prod.sh" "$TEST_DIR/script/"
touch "$TEST_DIR/production.env"
export DEPLOY_TEST_CALLS="$TEST_DIR/calls"
cat > "$TEST_DIR/bin/docker" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >> "$DEPLOY_TEST_CALLS"
case "$*" in
  *'pull migrate app') [ "${DEPLOY_TEST_FAIL:-}" != pull ] ;;
  *'run --rm --no-deps migrate') [ "${DEPLOY_TEST_FAIL:-}" != migrate ] ;;
  *'up -d --no-deps --wait --wait-timeout 120 app') [ "${DEPLOY_TEST_FAIL:-}" != health ] ;;
  *) exit 1 ;;
esac
SH
chmod +x "$TEST_DIR/bin/docker"
PATH="$TEST_DIR/bin:$PATH"
export PATH
deploy() { sh "$TEST_DIR/script/deploy-prod.sh" "$1" "$TEST_DIR/production.env"; }

deploy 1.2.9
test "$(wc -l < "$DEPLOY_TEST_CALLS" | tr -d ' ')" = 3
sed -n '1p' "$DEPLOY_TEST_CALLS" | grep -q 'pull migrate app$'
sed -n '2p' "$DEPLOY_TEST_CALLS" | grep -q 'run --rm --no-deps migrate$'
sed -n '3p' "$DEPLOY_TEST_CALLS" | grep -q 'up -d --no-deps --wait --wait-timeout 120 app$'

# 同版本再发也必须重跑迁移。
deploy 1.2.9
test "$(grep -c 'run --rm --no-deps migrate$' "$DEPLOY_TEST_CALLS")" = 2
for failure in pull migrate health; do
    : > "$DEPLOY_TEST_CALLS"
    export DEPLOY_TEST_FAIL="$failure"
    if deploy 1.2.9; then echo "Expected $failure failure" >&2; exit 1; fi
    if [ "$failure" != health ]; then
        if grep -q 'up -d' "$DEPLOY_TEST_CALLS"; then echo 'Application updated after failure' >&2; exit 1; fi
    fi
    test ! -d "$TEST_DIR/.deploy-prod.lock"
done
unset DEPLOY_TEST_FAIL
: > "$DEPLOY_TEST_CALLS"
for version in latest v1.2.9 1.2 1.2.9-migration 01.2.9; do
    if deploy "$version"; then echo 'Expected invalid version rejection' >&2; exit 1; fi
done
test ! -s "$DEPLOY_TEST_CALLS"
mkdir "$TEST_DIR/.deploy-prod.lock"
if deploy 1.2.9; then echo 'Expected concurrent deployment rejection' >&2; exit 1; fi
test ! -s "$DEPLOY_TEST_CALLS"
echo 'Deployment ordering, retries, failure handling, versions and lock tests passed.'
