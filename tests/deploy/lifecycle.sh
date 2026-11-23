#!/usr/bin/env bash
# Runs against real, locally built Docker images in CI; no cloud credentials.
set -Eeuo pipefail
SOURCE_ROOT=$(pwd)
TEST_ROOT=${DEPLOY_TEST_ROOT:?Set a temporary deployment test directory}
TAG=${IMAGE_TAG:?Set the locally built image tag}
PREFIX=${IMAGE_PREFIX:?Set the image prefix}
INSTALL="$TEST_ROOT/install"
CONFLICT="$TEST_ROOT/conflict"
TEST_PROJECT="hotel-ai-ci-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-1}"
INSTALL_PROJECT="$TEST_PROJECT-installer"
CONFLICT_PROJECT="$TEST_PROJECT-port-check"
CONFLICT_CONTAINER="$TEST_PROJECT-port-conflict"
RESTORE_VOLUME="$TEST_PROJECT-restore"
mkdir -p "$INSTALL" "$CONFLICT"
cp "$SOURCE_ROOT/deploy.sh" "$INSTALL/deploy.sh"
cp "$SOURCE_ROOT/deploy.sh" "$CONFLICT/deploy.sh"
deploy() { bash "$INSTALL/deploy.sh" "$@" --dir "$INSTALL" --non-interactive --skip-pull; }
dc() { docker compose --env-file "$INSTALL/.env" -p "$INSTALL_PROJECT" -f "$INSTALL/compose.yaml" "$@"; }
cleanup() {
  docker volume rm "$RESTORE_VOLUME" >/dev/null 2>&1 || true
  docker rm -f "$CONFLICT_CONTAINER" >/dev/null 2>&1 || true
  if [[ -f $CONFLICT/compose.yaml ]]; then docker compose --env-file "$CONFLICT/.env" -p "$CONFLICT_PROJECT" -f "$CONFLICT/compose.yaml" down --volumes --remove-orphans; fi
}
on_error() {
  local code=$?
  printf 'Installer lifecycle failed at line %s (exit %s).\n' "$1" "$code" >&2
  exit "$code"
}
trap cleanup EXIT
trap 'on_error "$LINENO"' ERR

# Only deploy.sh is present. Secrets, template and all state must be generated.
[[ $(find "$INSTALL" -mindepth 1 -maxdepth 1 | wc -l) -eq 1 ]]
deploy --tag "$TAG" --project-name "$INSTALL_PROJECT" 2>&1 | tee "$TEST_ROOT/initial.log"
[[ -f $INSTALL/deployed-version && $(stat -c '%a' "$INSTALL/.env") == 600 ]]
if grep -Eq '^(STORAGE_DRIVER|COS_[A-Z_]+)=' "$INSTALL/.env"; then echo 'Installer must not configure COS' >&2; exit 1; fi
ORIGINAL_CONFIG=$(sha256sum "$INSTALL/.env")
[[ $(grep -c '^CHANNEL_ENCRYPTION_KEY=' "$INSTALL/.env") -eq 1 ]]
while IFS= read -r field; do
  case "$field" in
    POSTGRES_PASSWORD=*|CHANNEL_ENCRYPTION_KEY=*)
      secret=${field#*=}; secret=${secret:1:${#secret}-2}
      if grep -Fq -- "$secret" "$TEST_ROOT/initial.log"; then echo 'Credential leaked in deployment output' >&2; exit 1; fi ;;
  esac
done < "$INSTALL/.env"
dc exec -T api node -e "require('node:fs').writeFileSync('/app/data/storage/ci-persistence.txt','persistent-local-file')"
[[ $(dc exec -T worker node -e "process.stdout.write(require('node:fs').readFileSync('/app/data/storage/ci-persistence.txt','utf8'))") == persistent-local-file ]]
dc exec -T postgres psql -U hotel -d hotel_ai -v ON_ERROR_STOP=1 -c "INSERT INTO \"User\" (id,username,\"passwordHash\",\"updatedAt\") VALUES ('00000000-0000-4000-8000-000000000123','deployment_persistence','not-a-valid-password-hash',now());"

# Repeat, stop and restart must preserve credentials and actual database rows.
deploy
[[ $(sha256sum "$INSTALL/.env") == "$ORIGINAL_CONFIG" ]]
deploy status
deploy logs --no-follow > "$TEST_ROOT/logs.txt"
deploy stop
deploy
[[ $(sha256sum "$INSTALL/.env") == "$ORIGINAL_CONFIG" ]]
[[ $(dc exec -T postgres psql -U hotel -d hotel_ai -Atc 'SELECT count(*) FROM "User"') == 1 ]]
[[ $(dc exec -T api node -e "process.stdout.write(require('node:fs').readFileSync('/app/data/storage/ci-persistence.txt','utf8'))") == persistent-local-file ]]

# A missing/mixed-version request must fail before stopping the active service.
BEFORE_VERSION=$(sha256sum "$INSTALL/deployed-version")
if deploy update --tag missing-ci-image > "$TEST_ROOT/missing-image.log" 2>&1; then echo 'Expected missing image rejection' >&2; exit 1; fi
[[ $(sha256sum "$INSTALL/deployed-version") == "$BEFORE_VERSION" ]]
curl -fsS --output /dev/null http://127.0.0.1:4000/api/v1/health/ready
docker tag "$PREFIX-server:$TAG" "$PREFIX-server:mixed-ci"
docker tag "$PREFIX-admin:$TAG" "$PREFIX-admin:mixed-ci"
printf 'FROM %s\nLABEL org.opencontainers.image.revision="0000000000000000000000000000000000000000"\n' "$PREFIX-web:$TAG" | docker build -t "$PREFIX-web:mixed-ci" -
if deploy update --tag mixed-ci > "$TEST_ROOT/mixed-image.log" 2>&1; then echo 'Expected mixed image rejection' >&2; exit 1; fi
[[ $(sha256sum "$INSTALL/.env") == "$ORIGINAL_CONFIG" ]]
[[ $(sha256sum "$INSTALL/deployed-version") == "$BEFORE_VERSION" ]]
curl -fsS --output /dev/null http://127.0.0.1:4000/api/v1/health/ready

# Update must create a real backup. Restore it to a temporary CI-only database.
deploy update --tag "$TAG"
[[ $(sha256sum "$INSTALL/.env") == "$ORIGINAL_CONFIG" ]]
BACKUP=$(find "$INSTALL/backups" -name database.dump -type f -print -quit)
[[ -n $BACKUP && -s $BACKUP && $(stat -c '%a' "$BACKUP") == 600 ]]
STORAGE_BACKUP="$(dirname "$BACKUP")/local-storage.tar.gz"
[[ -s $STORAGE_BACKUP && $(stat -c '%a' "$STORAGE_BACKUP") == 600 ]]
[[ $(tar -xOzf "$STORAGE_BACKUP" ./ci-persistence.txt) == persistent-local-file ]]
docker volume create "$RESTORE_VOLUME" >/dev/null
docker run --rm -i --user 0:0 --mount "type=volume,source=$RESTORE_VOLUME,target=/restore" --entrypoint tar "$PREFIX-server:$TAG" -C /restore -xzf - < "$STORAGE_BACKUP"
[[ $(docker run --rm --mount "type=volume,source=$RESTORE_VOLUME,target=/restore" --entrypoint node "$PREFIX-server:$TAG" -e "process.stdout.write(require('node:fs').readFileSync('/restore/ci-persistence.txt','utf8'))") == persistent-local-file ]]
docker volume rm "$RESTORE_VOLUME" >/dev/null
dc exec -T postgres createdb -U hotel deployment_restore_check
dc exec -T postgres pg_restore -U hotel --dbname=deployment_restore_check --no-owner --exit-on-error < "$BACKUP"
[[ $(dc exec -T postgres psql -U hotel -d deployment_restore_check -Atc 'SELECT username FROM "User"') == deployment_persistence ]]
dc exec -T postgres dropdb -U hotel deployment_restore_check
[[ $(dc exec -T postgres psql -U hotel -d hotel_ai -Atc 'SELECT count(*) FROM "User"') == 1 ]]
[[ $(dc exec -T api node -e "process.stdout.write(require('node:fs').readFileSync('/app/data/storage/ci-persistence.txt','utf8'))") == persistent-local-file ]]

# Inject a migration failure and verify explicit same-version recovery is required.
FAIL_TAG=sha-1111111111111111111111111111111111111111
BEFORE_VERSION=$(sha256sum "$INSTALL/deployed-version")
SECRETS_BEFORE=$(grep -E '^(POSTGRES_PASSWORD|CHANNEL_ENCRYPTION_KEY)=' "$INSTALL/.env" | sha256sum)
docker build --build-arg "BASE_IMAGE=$PREFIX-server:$TAG" -t "$PREFIX-server:$FAIL_TAG" - <<'DOCKER'
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
USER root
RUN printf '%s\n' 'process.exit(42);' > /app/node_modules/prisma/build/index.js
LABEL org.opencontainers.image.revision="1111111111111111111111111111111111111111"
USER node
DOCKER
for target in web admin; do
  printf 'FROM %s\nLABEL org.opencontainers.image.revision="1111111111111111111111111111111111111111"\n' "$PREFIX-$target:$TAG" | docker build -t "$PREFIX-$target:$FAIL_TAG" -
done
if deploy update --tag "$FAIL_TAG" > "$TEST_ROOT/migration-failure.log" 2>&1; then echo 'Expected migration failure' >&2; exit 1; fi
[[ $(cat "$INSTALL/.failed-version") == "$FAIL_TAG" ]]
[[ $(sha256sum "$INSTALL/deployed-version") == "$BEFORE_VERSION" ]]
[[ $(sha256sum "$INSTALL/.env") == "$ORIGINAL_CONFIG" ]]
if deploy --tag "$TAG" > "$TEST_ROOT/downgrade.log" 2>&1; then echo 'Expected unsafe downgrade rejection' >&2; exit 1; fi
printf 'FROM %s\nLABEL org.opencontainers.image.revision="1111111111111111111111111111111111111111"\n' "$PREFIX-server:$TAG" | docker build -t "$PREFIX-server:$FAIL_TAG" -
deploy update --tag "$FAIL_TAG"
[[ ! -f $INSTALL/.failed-version ]]
[[ $(grep -E '^(POSTGRES_PASSWORD|CHANNEL_ENCRYPTION_KEY)=' "$INSTALL/.env" | sha256sum) == "$SECRETS_BEFORE" ]]
[[ $(dc exec -T postgres psql -U hotel -d hotel_ai -Atc 'SELECT count(*) FROM "User"') == 1 ]]
[[ $(dc exec -T api node -e "process.stdout.write(require('node:fs').readFileSync('/app/data/storage/ci-persistence.txt','utf8'))") == persistent-local-file ]]

# Configure actual public entrypoints, preserving images, credentials and data.
BEFORE_CONFIGURE_VERSION=$(sha256sum "$INSTALL/deployed-version")
deploy configure --web-origin http://192.168.200.200:1000 --admin-origin https://admin.hotel.example
[[ $(sha256sum "$INSTALL/deployed-version") == "$BEFORE_CONFIGURE_VERSION" ]]
[[ $(grep -E '^(POSTGRES_PASSWORD|CHANNEL_ENCRYPTION_KEY)=' "$INSTALL/.env" | sha256sum) == "$SECRETS_BEFORE" ]]
[[ $(dc exec -T postgres psql -U hotel -d hotel_ai -Atc 'SELECT count(*) FROM "User"') == 1 ]]
[[ $(dc exec -T api node -e "process.stdout.write(require('node:fs').readFileSync('/app/data/storage/ci-persistence.txt','utf8'))") == persistent-local-file ]]
CONFIGURED_HASH=$(sha256sum "$INSTALL/.env")
if deploy configure --web-origin 'https://hotel.example/path' > "$TEST_ROOT/invalid-origin.log" 2>&1; then echo 'Expected invalid public URL rejection' >&2; exit 1; fi
[[ $(sha256sum "$INSTALL/.env") == "$CONFIGURED_HASH" ]]
deploy configure --web-origin http://localhost:3000 --admin-origin http://localhost:3001

# Verify a foreign listener is rejected rather than replaced.
docker run -d --name "$CONFLICT_CONTAINER" -p 127.0.0.1:3100:3000 "$PREFIX-web:$TAG"

if WEB_PORT=3100 ADMIN_PORT=3101 API_PUBLISH_PORT=4100 bash "$CONFLICT/deploy.sh" --dir "$CONFLICT" --project-name "$CONFLICT_PROJECT" --tag "$TAG" --non-interactive --skip-pull > "$TEST_ROOT/port-conflict.log" 2>&1; then echo 'Expected occupied port rejection' >&2; exit 1; fi
[[ ! -f $CONFLICT/deployed-version ]]
curl -fsS --output /dev/null http://127.0.0.1:4000/api/v1/health/ready
echo 'Installer lifecycle, backup/restore, failed migration/recovery, credential and port guards passed.'
