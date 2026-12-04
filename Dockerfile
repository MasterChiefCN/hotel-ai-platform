# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates fontconfig \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@11.25.0
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS manifests
ENV DATABASE_URL=postgresql://build:build@127.0.0.1/build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY packages/announcement-ui/package.json ./packages/announcement-ui/package.json
COPY prisma/schema.prisma ./prisma/schema.prisma

FROM manifests AS dependencies
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store

FROM dependencies AS sources
COPY . .

FROM sources AS server-build
RUN pnpm db:generate && pnpm exec tsc -p tsconfig.build.json

FROM manifests AS server-dependencies
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter hotel-ai-platform install --prod --frozen-lockfile --store-dir=/pnpm/store \
    && pnpm db:generate

FROM base AS server
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=4000 API_DOCS_ENABLED=false
RUN mkdir -p /app/data/storage && chown -R node:node /app/data
COPY --from=server-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=server-build --chown=node:node /app/dist ./dist
COPY --chown=node:node packages/ota/assets ./packages/ota/assets
COPY --chown=node:node package.json ./
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node scripts/smoke-compose.mjs ./scripts/smoke-compose.mjs
COPY --chown=node:node scripts/smoke-identity.mjs ./scripts/smoke-identity.mjs
COPY --chown=node:node scripts/smoke-proxy.mjs ./scripts/smoke-proxy.mjs
USER node
EXPOSE 4000
CMD ["node", "dist/apps/api/src/main.js"]

FROM sources AS web-build
ENV DOCKER_BUILD=true
RUN pnpm --filter @hotel/web build

FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 API_INTERNAL_URL=http://api:4000
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

FROM sources AS admin-build
RUN pnpm --filter @hotel/admin build

FROM nginxinc/nginx-unprivileged:stable-alpine AS admin
COPY deploy/nginx/admin.conf /etc/nginx/conf.d/default.conf
COPY --from=admin-build /app/apps/admin/dist /usr/share/nginx/html
EXPOSE 8080
