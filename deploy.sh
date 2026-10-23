#!/usr/bin/env bash
# Hotel AI Linux installer. Only Bash, core utilities and Docker Compose are required.
set +x
set -Eeuo pipefail
umask 077

COMMAND=deploy
DEPLOY_DIR=/opt/hotel-ai
REQUESTED_TAG=
PROJECT_OPTION=
WEB_ORIGIN_OPTION=
ADMIN_ORIGIN_OPTION=
NON_INTERACTIVE=0
SKIP_PULL=0
FOLLOW_LOGS=1
STAGE=arguments
MIGRATION_STARTED=0
ROLLOUT_DONE=0
ACTUAL_TAG=
REGISTRY_TOKEN=${GHCR_TOKEN:-}
unset GHCR_TOKEN
declare -A CFG=()
CONFIG_KEYS=(CONFIG_VERSION COMPOSE_PROJECT_NAME IMAGE_PREFIX IMAGE_TAG POSTGRES_PASSWORD CHANNEL_ENCRYPTION_KEY APP_ENV STORAGE_DRIVER WEB_PORT ADMIN_PORT API_PUBLISH_PORT WEB_ORIGIN ADMIN_ORIGIN COS_SECRET_ID COS_SECRET_KEY COS_SECURITY_TOKEN COS_BUCKET COS_REGION COS_PREFIX COS_SIGNED_URL_TTL_SECONDS)

say() { printf '[hotel-ai] %s\n' "$*"; }
die() { printf '[hotel-ai] %s (stage: %s)\n' "$*" "$STAGE" >&2; exit 1; }
usage() {
  cat <<'HELP'
Hotel AI deployment (Linux amd64, Docker Compose >= 2.24)
  bash deploy.sh [deploy|update|configure|status|logs|stop] [options]
  --dir PATH          Deployment directory (default /opt/hotel-ai)
  --tag TAG           Requested image tag (first deploy/update default: latest)
  --project-name NAME Compose project name on first deploy
  --web-origin URL    Browser-facing Web URL, e.g. https://hotel.example.com
  --admin-origin URL  Browser-facing Admin URL, e.g. https://admin.example.com
  --non-interactive   Use preview defaults or DEPLOY_MODE=cos and COS_* variables
  --skip-pull         Use existing local application images (offline/CI)
  --no-follow         Print logs without following
  --help              Show this help

First deploy optionally reads IMAGE_PREFIX, IMAGE_TAG, WEB_PORT, ADMIN_PORT,
API_PUBLISH_PORT, WEB_ORIGIN, ADMIN_ORIGIN and COS_* from the environment.
GHCR_USERNAME/GHCR_TOKEN can authenticate unattended pulls. Secrets are never
sourced as shell code. Existing deployment credentials are preserved.
HELP
}
while (($#)); do
  case "$1" in
    deploy|update|configure|status|logs|stop) COMMAND=$1; shift ;;
    --dir|--tag|--project-name|--web-origin|--admin-origin)
      (($# >= 2)) || die "Missing value for $1"
      case "$1" in --dir) DEPLOY_DIR=$2;; --tag) REQUESTED_TAG=$2;; --project-name) PROJECT_OPTION=$2;; --web-origin) WEB_ORIGIN_OPTION=$2;; --admin-origin) ADMIN_ORIGIN_OPTION=$2;; esac
      shift 2 ;;
    --non-interactive) NON_INTERACTIVE=1; shift ;;
    --skip-pull) SKIP_PULL=1; shift ;;
    --no-follow) FOLLOW_LOGS=0; shift ;;
    --help|-h) usage; exit 0 ;;
    *) die "Unknown argument: $1" ;;
  esac
done

on_error() {
  local code=$?
  trap - ERR
  if ((MIGRATION_STARTED && !ROLLOUT_DONE)) && [[ -n $ACTUAL_TAG ]]; then
    printf '%s\n' "$ACTUAL_TAG" > "$DEPLOY_DIR/.failed-version"
    say "Migration/startup may have changed the database; no automatic downgrade was performed."
    say "Keep backups and resolve the failure, then retry with --tag $ACTUAL_TAG."
  fi
  printf '[hotel-ai] Failed at stage: %s (exit %s).\n' "$STAGE" "$code" >&2
  printf '[hotel-ai] Configuration and backups are retained in %s. Use logs/status for diagnosis.\n' "$DEPLOY_DIR" >&2
  exit "$code"
}
trap on_error ERR

prompt() {
  local target=$1 label=$2 default=${3:-} secret=${4:-0} answer
  if ((NON_INTERACTIVE)); then answer=$default
  else
    [[ -t 0 ]] || die 'Interactive configuration requires a terminal; use --non-interactive.'
    if ((secret)); then read -r -s -p "$label: " answer; printf '\n' >&2
    else read -r -p "$label [$default]: " answer; fi
    answer=${answer:-$default}
  fi
  printf -v "$target" '%s' "$answer"
}
random_hex() { od -An -N "$1" -tx1 /dev/urandom | tr -d ' \n'; }

configure_origins() {
  if [[ -n $WEB_ORIGIN_OPTION ]]; then CFG[WEB_ORIGIN]=$WEB_ORIGIN_OPTION
  else prompt 'CFG[WEB_ORIGIN]' 'Web browser URL (scheme + domain/IP + optional port)' "${CFG[WEB_ORIGIN]}"; fi
  if [[ -n $ADMIN_ORIGIN_OPTION ]]; then CFG[ADMIN_ORIGIN]=$ADMIN_ORIGIN_OPTION
  else prompt 'CFG[ADMIN_ORIGIN]' 'Admin browser URL (scheme + domain/IP + optional port)' "${CFG[ADMIN_ORIGIN]}"; fi
}

normalize_origin() {
  local value=${1%/} scheme host port label octet
  local labels=()
  [[ $value =~ ^(https?)://(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9][a-zA-Z0-9.-]*)(:([0-9]{1,5}))?$ ]] || die 'Browser URL must be http(s)://domain-or-IP[:port], without a path, query, wildcard or credentials.'
  scheme=${BASH_REMATCH[1]}; host=${BASH_REMATCH[2],,}; port=${BASH_REMATCH[4]}
  if [[ $host != \[* ]]; then
    IFS='.' read -r -a labels <<< "$host"
    [[ ${#host} -le 253 && $host != *. ]] || die 'Invalid browser URL host.'
    for label in "${labels[@]}"; do [[ $label =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die 'Invalid browser URL host.'; done
    if [[ $host =~ ^[0-9.]+$ ]]; then
      [[ ${#labels[@]} -eq 4 ]] || die 'IPv4 address must contain four octets.'
      for octet in "${labels[@]}"; do
        if [[ ! $octet =~ ^(0|[1-9][0-9]{0,2})$ ]] || ((10#$octet > 255)); then die 'Invalid IPv4 address.'; fi
      done
    fi
  fi
  if [[ -n $port ]]; then
    ((10#$port >= 1 && 10#$port <= 65535)) || die 'Invalid browser URL port.'
    port=$((10#$port))
    if [[ $scheme:$port == http:80 || $scheme:$port == https:443 ]]; then port=; fi
  fi
  printf '%s://%s%s' "$scheme" "$host" "${port:+:$port}"
}

check_dependencies() {
  [[ ${BASH_VERSINFO[0]} -ge 4 ]] || die 'Bash 4+ is required.'
  [[ $(uname -s) == Linux ]] || die 'This installer runs on Linux.'
  local cmd version major minor architecture
  for cmd in docker od tr flock date mv cp mkdir chmod env find grep cat rm; do command -v "$cmd" >/dev/null || die "Missing command: $cmd"; done
  docker info >/dev/null 2>&1 || die 'Cannot access Docker. Start Docker and run as a user with Docker permission.'
  version=$(docker compose version --short)
  version=${version#v}
  [[ $version =~ ^([0-9]+)\.([0-9]+)\. ]] || die 'Cannot determine Compose version.'
  major=${BASH_REMATCH[1]}; minor=${BASH_REMATCH[2]}
  ((major > 2 || (major == 2 && minor >= 24))) || die 'Docker Compose >= 2.24 is required.'
  architecture=$(docker info --format '{{.Architecture}}')
  [[ $architecture == x86_64 || $architecture == amd64 ]] || die 'Published images currently require a Linux amd64 Docker host.'
}

load_config() {
  local line key value allowed known
  [[ ! -L $DEPLOY_DIR/.env ]] || die 'Refusing a symlinked .env.'
  while IFS= read -r line || [[ -n $line ]]; do
    [[ -z $line || $line == \#* ]] && continue
    [[ $line == *=* ]] || die 'Invalid configuration format.'
    key=${line%%=*}; value=${line#*=}; allowed=0
    # 兼容读取旧配置；安装码已移除，后续保存时不再保留。
    [[ $key != SETUP_TOKEN ]] || continue
    for known in "${CONFIG_KEYS[@]}"; do [[ $key != "$known" ]] || allowed=1; done
    ((allowed)) || die 'Unknown configuration field.'
    [[ $value == \'*\' && ${#value} -ge 2 ]] || die "Invalid quoting for $key"
    value=${value:1:${#value}-2}
    [[ $value != *\'* && $value != *\\* && $value != *$'\r'* ]] || die "Invalid characters for $key"
    CFG[$key]=$value
  done < "$DEPLOY_DIR/.env"
}

new_config() {
  local mode region bucket key_id key_secret token port
  prompt mode 'Storage mode (preview/cos)' "${DEPLOY_MODE:-preview}"
  [[ $mode == preview || $mode == cos ]] || die 'DEPLOY_MODE must be preview or cos.'
  CFG[CONFIG_VERSION]=1
  CFG[COMPOSE_PROJECT_NAME]=${PROJECT_OPTION:-hotel-ai-managed}
  CFG[IMAGE_PREFIX]=${IMAGE_PREFIX:-ghcr.io/masterchiefcn/hotel-ai-platform}
  CFG[IMAGE_TAG]=${REQUESTED_TAG:-${IMAGE_TAG:-latest}}
  CFG[POSTGRES_PASSWORD]=$(random_hex 24)
  CFG[CHANNEL_ENCRYPTION_KEY]=$(random_hex 32)
  CFG[APP_ENV]=development; CFG[STORAGE_DRIVER]=memory
  for port in WEB_PORT ADMIN_PORT API_PUBLISH_PORT; do
    case "$port" in WEB_PORT) CFG[$port]=${WEB_PORT:-3000};; ADMIN_PORT) CFG[$port]=${ADMIN_PORT:-3001};; API_PUBLISH_PORT) CFG[$port]=${API_PUBLISH_PORT:-4000};; esac
  done
  CFG[WEB_ORIGIN]=${WEB_ORIGIN:-http://localhost:${CFG[WEB_PORT]}}
  CFG[ADMIN_ORIGIN]=${ADMIN_ORIGIN:-http://localhost:${CFG[ADMIN_PORT]}}
  configure_origins
  CFG[COS_SECRET_ID]=; CFG[COS_SECRET_KEY]=; CFG[COS_SECURITY_TOKEN]=; CFG[COS_BUCKET]=
  CFG[COS_REGION]=ap-guangzhou; CFG[COS_PREFIX]=hotel-ai; CFG[COS_SIGNED_URL_TTL_SECONDS]=300
  if [[ $mode == cos ]]; then
    prompt region 'COS region' "${COS_REGION:-ap-guangzhou}"
    prompt bucket 'COS bucket including APPID suffix' "${COS_BUCKET:-}"
    prompt key_id 'COS SecretId' "${COS_SECRET_ID:-}" 1
    prompt key_secret 'COS SecretKey' "${COS_SECRET_KEY:-}" 1
    prompt token 'COS security token (optional)' "${COS_SECURITY_TOKEN:-}" 1
    CFG[APP_ENV]=production; CFG[STORAGE_DRIVER]=cos
    CFG[COS_REGION]=$region; CFG[COS_BUCKET]=$bucket; CFG[COS_SECRET_ID]=$key_id; CFG[COS_SECRET_KEY]=$key_secret; CFG[COS_SECURITY_TOKEN]=$token
    CFG[COS_PREFIX]=${COS_PREFIX:-hotel-ai}
  fi
}

validate_config() {
  local key value port
  for key in "${CONFIG_KEYS[@]}"; do
    [[ -v CFG[$key] ]] || die "Missing configuration field: $key"
    value=${CFG[$key]}
    [[ $value != *\'* && $value != *\\* && $value != *$'\n'* && $value != *$'\r'* ]] || die "Unsupported configuration characters: $key"
  done
  [[ ${CFG[CONFIG_VERSION]} == 1 ]] || die 'Unsupported configuration version.'
  [[ ${CFG[COMPOSE_PROJECT_NAME]} =~ ^[a-z0-9][a-z0-9_-]{0,49}$ ]] || die 'Invalid Compose project name.'
  [[ ${CFG[IMAGE_PREFIX]} =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+$ ]] || die 'Invalid GHCR image prefix.'
  [[ ${CFG[POSTGRES_PASSWORD]} =~ ^[a-f0-9]{48}$ && ${CFG[CHANNEL_ENCRYPTION_KEY]} =~ ^[a-f0-9]{64}$ ]] || die 'Invalid stored credentials; preserve the original generated values.'
  for port in WEB_PORT ADMIN_PORT API_PUBLISH_PORT; do
    value=${CFG[$port]}
    [[ $value =~ ^[0-9]{1,5}$ ]] || die "Invalid port: $port"
    ((10#$value >= 1 && 10#$value <= 65535)) || die "Invalid port: $port"
    CFG[$port]=$((10#$value))
  done
  [[ ${CFG[WEB_PORT]} != "${CFG[ADMIN_PORT]}" && ${CFG[WEB_PORT]} != "${CFG[API_PUBLISH_PORT]}" && ${CFG[ADMIN_PORT]} != "${CFG[API_PUBLISH_PORT]}" ]] || die 'Application ports must be distinct.'
  for key in WEB_ORIGIN ADMIN_ORIGIN; do CFG[$key]=$(normalize_origin "${CFG[$key]}"); done
  [[ ${CFG[COS_SIGNED_URL_TTL_SECONDS]} =~ ^[0-9]+$ ]] || die 'Invalid COS URL lifetime.'
  ((CFG[COS_SIGNED_URL_TTL_SECONDS] >= 1 && CFG[COS_SIGNED_URL_TTL_SECONDS] <= 3600)) || die 'Invalid COS URL lifetime.'
  [[ ${CFG[COS_PREFIX]} =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]] || die 'Invalid COS prefix.'
  case "${CFG[APP_ENV]}:${CFG[STORAGE_DRIVER]}" in
    development:memory) ;;
    production:cos)
      for key in COS_SECRET_ID COS_SECRET_KEY COS_BUCKET COS_REGION; do [[ -n ${CFG[$key]} ]] || die "COS mode requires $key"; done
      [[ ${CFG[COS_BUCKET]} =~ ^.+-[0-9]+$ ]] || die 'COS bucket must include APPID.' ;;
    *) die 'Use development/memory or production/cos.' ;;
  esac
}

save_config() {
  local key destination=$1
  [[ ! -L $destination ]] || die 'Refusing a symlinked configuration destination.'
  : > "$destination.tmp"
  for key in "${CONFIG_KEYS[@]}"; do printf "%s='%s'\n" "$key" "${CFG[$key]}" >> "$destination.tmp"; done
  chmod 600 "$destination.tmp"
  mv -- "$destination.tmp" "$destination"
}

dc() {
  local key
  local clean=(env -u SETUP_TOKEN)
  for key in "${CONFIG_KEYS[@]}"; do clean+=(-u "$key"); done
  "${clean[@]}" docker compose --project-directory "$DEPLOY_DIR" --env-file "$ENV_FILE" -p "${CFG[COMPOSE_PROJECT_NAME]}" -f "$DEPLOY_DIR/compose.yaml" "$@"
}

authenticate() {
  local username=${GHCR_USERNAME:-MasterChiefCN} token=${REGISTRY_TOKEN:-}
  if [[ -z $token ]]; then
    ((NON_INTERACTIVE == 0)) || die 'GHCR pull failed; authenticate Docker or provide GHCR_USERNAME/GHCR_TOKEN.'
    prompt username 'GitHub username' "$username"
    prompt token 'GitHub PAT classic with read:packages' '' 1
  fi
  [[ -n $token ]] || die 'An access token is required.'
  printf '%s' "$token" | docker login ghcr.io --username "$username" --password-stdin
  unset token REGISTRY_TOKEN
}

prepare_images() {
  local requested=$1 target image revision common='' id
  [[ $requested =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || die 'Invalid image tag.'
  for target in server web admin; do
    image="${CFG[IMAGE_PREFIX]}-$target:$requested"
    if ((SKIP_PULL)); then
      docker image inspect "$image" >/dev/null 2>&1 || die "Local image missing: $image"
    elif [[ $COMMAND == deploy && -f $DEPLOY_DIR/deployed-version && -z $REQUESTED_TAG ]] && docker image inspect "$image" >/dev/null 2>&1; then
      :
    elif ! docker pull "$image"; then
      authenticate
      docker pull "$image"
    fi
    revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
    [[ $revision =~ ^[a-f0-9]{40}$ ]] || die "Image revision label missing/invalid: $target. Use images from the updated publishing workflow."
    [[ -z $common || $revision == "$common" ]] || die 'Images belong to different commits; retry after publishing finishes.'
    common=$revision
  done
  [[ $requested != sha-* || $requested == "sha-$common" ]] || die 'SHA tag does not match image revision.'
  ACTUAL_TAG="sha-$common"
  for target in server web admin; do
    image="${CFG[IMAGE_PREFIX]}-$target"
    docker tag "$image:$requested" "$image:$ACTUAL_TAG"
    id=$(docker image inspect --format '{{.Id}}' "$image:$ACTUAL_TAG")
    [[ $id == sha256:* ]] || die 'Cannot inspect local image.'
  done
  CFG[IMAGE_TAG]=$ACTUAL_TAG
}

check_ports() {
  local service port internal id
  for service in web admin api; do
    case "$service" in web) port=${CFG[WEB_PORT]}; internal=3000;; admin) port=${CFG[ADMIN_PORT]}; internal=8080;; api) port=${CFG[API_PUBLISH_PORT]}; internal=4000;; esac
    id=$(dc ps -q "$service")
    if [[ -n $id ]] && docker port "$id" "$internal/tcp" 2>/dev/null | grep -Fxq -- "127.0.0.1:$port"; then continue; fi
    if docker ps --format '{{.Ports}}' | grep -Eq "(^|, )(127\\.0\\.0\\.1|0\\.0\\.0\\.0):${port}->"; then
      die "Port $port is published by another Docker container."
    fi
    docker run --rm --network host --user 0:0 --entrypoint node "${CFG[IMAGE_PREFIX]}-server:$ACTUAL_TAG" -e '
      const s=require("node:net").createServer();
      s.on("error",()=>{console.error("Port unavailable: "+process.argv[1]);process.exit(1)});
      s.listen(Number(process.argv[1]),"127.0.0.1",()=>s.close());
    ' "$port"
  done
}

backup_database() {
  local backup timestamp
  timestamp="$(date -u +%Y%m%dT%H%M%SZ)-$(random_hex 4)"
  backup="$DEPLOY_DIR/backups/$timestamp"
  mkdir -p "$backup"
  dc up -d --wait --wait-timeout 180 postgres redis
  dc stop --timeout 30 web admin api worker
  cp -- "$DEPLOY_DIR/.env" "$backup/environment"
  cp -- "$DEPLOY_DIR/compose.yaml" "$backup/compose.yaml"
  cp -- "$DEPLOY_DIR/deployed-version" "$backup/deployed-version"
  dc exec -T postgres pg_dump -U hotel -d hotel_ai --format=custom > "$backup/database.dump.partial"
  [[ -s $backup/database.dump.partial ]] || die 'Database backup is empty.'
  dc exec -T postgres pg_restore --list < "$backup/database.dump.partial" >/dev/null
  mv -- "$backup/database.dump.partial" "$backup/database.dump"
  say "Database backup saved: $backup/database.dump"
}

record_version() {
  local target
  {
    printf 'TAG=%s\nUTC=%s\n' "$ACTUAL_TAG" "$(date -u +%FT%TZ)"
    for target in server web admin; do
      printf '%s_IMAGE=%s\n' "$target" "$(docker image inspect --format '{{.Id}}' "${CFG[IMAGE_PREFIX]}-$target:$ACTUAL_TAG")"
    done
  } > "$DEPLOY_DIR/deployed-version.tmp"
  mv -- "$DEPLOY_DIR/deployed-version.tmp" "$DEPLOY_DIR/deployed-version"
}

write_compose() {
  [[ ! -L $DEPLOY_DIR/compose.yaml ]] || die 'Refusing a symlinked Compose file.'
  cat > "$DEPLOY_DIR/compose.yaml.tmp" <<'COMPOSE_TEMPLATE'
x-app-environment: &app-environment
  NODE_ENV: ${APP_ENV:-development}
  API_HOST: 0.0.0.0
  API_PORT: '4000'
  API_DOCS_ENABLED: 'false'
  WEB_ORIGIN: ${WEB_ORIGIN:-http://localhost:3000}
  ADMIN_ORIGIN: ${ADMIN_ORIGIN:-http://localhost:3001}
  DATABASE_URL: postgresql://hotel:${POSTGRES_PASSWORD:?Run deploy.sh to create configuration}@postgres:5432/hotel_ai?schema=public
  REDIS_URL: redis://redis:6379/0
  CHANNEL_ENCRYPTION_KEY: ${CHANNEL_ENCRYPTION_KEY:?Run deploy.sh to create configuration}
  STORAGE_DRIVER: ${STORAGE_DRIVER:-memory}
  COS_SECRET_ID: ${COS_SECRET_ID:-}
  COS_SECRET_KEY: ${COS_SECRET_KEY:-}
  COS_SECURITY_TOKEN: ${COS_SECURITY_TOKEN:-}
  COS_BUCKET: ${COS_BUCKET:-}
  COS_REGION: ${COS_REGION:-ap-guangzhou}
  COS_PREFIX: ${COS_PREFIX:-hotel-ai}
  COS_SIGNED_URL_TTL_SECONDS: ${COS_SIGNED_URL_TTL_SECONDS:-300}

services:
  postgres:
    image: postgres:17.6-alpine
    environment:
      POSTGRES_DB: hotel_ai
      POSTGRES_USER: hotel
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?Run deploy.sh to create configuration}
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U hotel -d hotel_ai']
      interval: 3s
      timeout: 3s
      retries: 20
    restart: unless-stopped
  redis:
    image: redis:7.4.6-alpine
    command: ['redis-server', '--appendonly', 'yes', '--maxmemory-policy', 'noeviction']
    volumes:
      - redis_data:/data
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
      interval: 3s
      timeout: 3s
      retries: 20
    restart: unless-stopped

  migrate:
    image: ${IMAGE_PREFIX:-ghcr.io/masterchiefcn/hotel-ai-platform}-server:${IMAGE_TAG:-latest}
    environment:
      DATABASE_URL: postgresql://hotel:${POSTGRES_PASSWORD:?Run deploy.sh to create configuration}@postgres:5432/hotel_ai?schema=public
    command: ['node', 'node_modules/prisma/build/index.js', 'migrate', 'deploy']
    depends_on:
      postgres:
        condition: service_healthy
    restart: 'no'

  api:
    image: ${IMAGE_PREFIX:-ghcr.io/masterchiefcn/hotel-ai-platform}-server:${IMAGE_TAG:-latest}
    environment: *app-environment
    ports:
      - '127.0.0.1:${API_PUBLISH_PORT:-4000}:4000'
    depends_on:
      migrate:
        condition: service_completed_successfully
      redis:
        condition: service_healthy
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ]
      interval: 5s
      timeout: 10s
      start_period: 15s
      retries: 12
    init: true
    restart: unless-stopped

  worker:
    image: ${IMAGE_PREFIX:-ghcr.io/masterchiefcn/hotel-ai-platform}-server:${IMAGE_TAG:-latest}
    environment: *app-environment
    command: ['node', 'dist/apps/worker/src/main.js']
    depends_on:
      migrate:
        condition: service_completed_successfully
      redis:
        condition: service_healthy
    init: true
    stop_grace_period: 30s
    restart: unless-stopped

  web:
    image: ${IMAGE_PREFIX:-ghcr.io/masterchiefcn/hotel-ai-platform}-web:${IMAGE_TAG:-latest}
    ports:
      - '127.0.0.1:${WEB_PORT:-3000}:3000'
    depends_on:
      api:
        condition: service_healthy
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:3000').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ]
      interval: 5s
      timeout: 5s
      start_period: 10s
      retries: 12
    init: true
    restart: unless-stopped

  admin:
    image: ${IMAGE_PREFIX:-ghcr.io/masterchiefcn/hotel-ai-platform}-admin:${IMAGE_TAG:-latest}
    ports:
      - '127.0.0.1:${ADMIN_PORT:-3001}:8080'
    depends_on:
      api:
        condition: service_healthy
    healthcheck:
      test: ['CMD', 'wget', '-q', '-O', '/dev/null', 'http://127.0.0.1:8080/healthz']
      interval: 5s
      timeout: 5s
      retries: 12
    restart: unless-stopped

volumes:
  postgres_data:
  redis_data:
COMPOSE_TEMPLATE
  mv -- "$DEPLOY_DIR/compose.yaml.tmp" "$DEPLOY_DIR/compose.yaml"
}

main() {
  STAGE=environment
  check_dependencies
  [[ -d $DEPLOY_DIR ]] || {
    [[ $COMMAND == deploy ]] || die 'No deployment exists in this directory.'
    if ! mkdir -p -- "$DEPLOY_DIR" 2>/dev/null; then
      ((NON_INTERACTIVE == 0)) || die 'Deployment directory is not writable; specify --dir.'
      prompt DEPLOY_DIR 'Writable deployment directory' "$HOME/hotel-ai"
      mkdir -p -- "$DEPLOY_DIR"
    fi
  }
  DEPLOY_DIR=$(cd -- "$DEPLOY_DIR" && pwd -P)
  [[ ! -L $DEPLOY_DIR/.hotel-ai-deploy ]] || die 'Refusing a symlinked deployment marker.'
  if [[ ! -f $DEPLOY_DIR/.hotel-ai-deploy ]]; then
    [[ $COMMAND == deploy ]] || die 'This directory is not managed by deploy.sh.'
    [[ ! -L $DEPLOY_DIR/.env && ! -e $DEPLOY_DIR/.env && ! -e $DEPLOY_DIR/compose.yaml ]] || die 'Directory contains unmanaged configuration; choose a fresh --dir.'
    [[ -z $(find "$DEPLOY_DIR" -mindepth 1 -maxdepth 1 ! -name deploy.sh ! -name .deploy.lock -print -quit) ]] || die 'Choose an empty deployment directory (deploy.sh is allowed).'
  fi
  chmod 700 "$DEPLOY_DIR"
  if [[ $COMMAND != status && $COMMAND != logs ]]; then
    exec 9> "$DEPLOY_DIR/.deploy.lock"
    flock -n 9 || die 'Another deployment operation is running.'
  fi
  [[ -f $DEPLOY_DIR/.hotel-ai-deploy ]] || printf 'initializing\n' > "$DEPLOY_DIR/.hotel-ai-deploy"
  ENV_FILE="$DEPLOY_DIR/.env"
  if [[ -f $ENV_FILE ]]; then load_config
  else
    [[ $COMMAND == deploy && $(cat "$DEPLOY_DIR/.hotel-ai-deploy") == initializing ]] || die 'Stored configuration is missing; restore it from backup instead of generating new credentials.'
    STAGE=configuration
    new_config
    validate_config
    if [[ -n $(docker ps -aq --filter "label=com.docker.compose.project=${CFG[COMPOSE_PROJECT_NAME]}") ]] || docker volume inspect "${CFG[COMPOSE_PROJECT_NAME]}_postgres_data" >/dev/null 2>&1; then
      die 'This project already has Docker resources. Restore its original configuration or choose another --project-name.'
    fi
    save_config "$ENV_FILE"
    printf '1\n' > "$DEPLOY_DIR/.hotel-ai-deploy"
  fi
  if [[ -n $WEB_ORIGIN_OPTION || -n $ADMIN_ORIGIN_OPTION ]]; then
    [[ $COMMAND == deploy || $COMMAND == update || $COMMAND == configure ]] || die 'Browser URL options require deploy, update or configure.'
    [[ -z $WEB_ORIGIN_OPTION ]] || CFG[WEB_ORIGIN]=$WEB_ORIGIN_OPTION
    [[ -z $ADMIN_ORIGIN_OPTION ]] || CFG[ADMIN_ORIGIN]=$ADMIN_ORIGIN_OPTION
  fi
  if [[ $COMMAND == configure ]]; then
    [[ -f $DEPLOY_DIR/deployed-version && ! -f $DEPLOY_DIR/.failed-version ]] || die 'Configure requires a successful deployment without a failed rollout.'
    [[ -z $REQUESTED_TAG ]] || die 'Use update to change image versions.'
    ((NON_INTERACTIVE == 0)) || [[ -n $WEB_ORIGIN_OPTION || -n $ADMIN_ORIGIN_OPTION ]] || die 'Configure requires --web-origin and/or --admin-origin in non-interactive mode.'
    configure_origins
  fi
  validate_config
  [[ -z $PROJECT_OPTION || $PROJECT_OPTION == "${CFG[COMPOSE_PROJECT_NAME]}" ]] || die 'Existing deployment project name cannot be changed.'
  case "$COMMAND" in
    status) dc ps -a; [[ ! -f $DEPLOY_DIR/deployed-version ]] || cat "$DEPLOY_DIR/deployed-version"; return ;;
    logs) if ((FOLLOW_LOGS)); then dc logs -f --tail=100; else dc logs --tail=100; fi; return ;;
    stop) dc stop --timeout 30; say 'Services stopped; configuration and data volumes retained.'; return ;;
    configure)
      STAGE=configure
      cp -- "$ENV_FILE" "$DEPLOY_DIR/.env.before-configure-$(date -u +%Y%m%dT%H%M%SZ)-$(random_hex 3)"
      write_compose
      save_config "$DEPLOY_DIR/.env.pending"
      ENV_FILE="$DEPLOY_DIR/.env.pending"
      dc config --quiet
      dc up -d --wait --wait-timeout 180 postgres redis
      dc up -d --no-deps --no-build --pull never --wait --wait-timeout 180 api worker web admin
      dc exec -T api node scripts/smoke-compose.mjs
      mv -- "$DEPLOY_DIR/.env.pending" "$DEPLOY_DIR/.env"
      rm -f -- "$DEPLOY_DIR/setup-code.txt"
      say "Browser URLs configured: Web ${CFG[WEB_ORIGIN]}; Admin ${CFG[ADMIN_ORIGIN]}"
      return ;;
  esac
  if [[ -f $DEPLOY_DIR/.failed-version ]]; then
    [[ -n $REQUESTED_TAG && $REQUESTED_TAG == "$(cat "$DEPLOY_DIR/.failed-version")" ]] || die 'A previous rollout failed after migration started. Resolve it and explicitly retry the same --tag; inspect logs/status first.'
  fi
  [[ $COMMAND != update || -f $DEPLOY_DIR/deployed-version ]] || die 'No successful deployment exists; use deploy first.'
  STAGE=images
  local previous_tag=${CFG[IMAGE_TAG]}
  local wanted=${REQUESTED_TAG:-${CFG[IMAGE_TAG]}}
  [[ $COMMAND != update || -n $REQUESTED_TAG ]] || wanted=latest
  prepare_images "$wanted"
  if [[ $COMMAND == deploy && -f $DEPLOY_DIR/deployed-version && $ACTUAL_TAG != "$previous_tag" ]]; then
    die 'A version change requires update so that the database is backed up first.'
  fi
  [[ -f $DEPLOY_DIR/compose.yaml ]] || write_compose
  STAGE=ports
  check_ports
  if [[ $COMMAND == update ]]; then
    STAGE=backup
    backup_database
  fi
  write_compose
  save_config "$DEPLOY_DIR/.env.pending"
  ENV_FILE="$DEPLOY_DIR/.env.pending"
  STAGE=compose-validation
  dc config --quiet
  STAGE=database-and-redis
  dc up -d --wait --wait-timeout 180 postgres redis
  STAGE=migrations-and-startup
  MIGRATION_STARTED=1
  dc rm --force --stop migrate
  dc up -d --no-build --pull never --wait --wait-timeout 180
  STAGE=application-health-and-worker
  dc exec -T api node scripts/smoke-compose.mjs
  STAGE=record-version
  mv -- "$DEPLOY_DIR/.env.pending" "$DEPLOY_DIR/.env"
  ENV_FILE="$DEPLOY_DIR/.env"
  record_version
  rm -f -- "$DEPLOY_DIR/.failed-version"
  ROLLOUT_DONE=1
  rm -f -- "$DEPLOY_DIR/setup-code.txt"
  say "Ready: $ACTUAL_TAG; directory: $DEPLOY_DIR"
  say "Web ${CFG[WEB_ORIGIN]}; Admin ${CFG[ADMIN_ORIGIN]}; API http://localhost:${CFG[API_PUBLISH_PORT]}"
  say 'Ports listen on server loopback. Use an SSH tunnel or a configured reverse proxy.'
  say 'First installation: open the Web /setup page and create the administrator with a username and password.'
}
main
