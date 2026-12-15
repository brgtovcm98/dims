# syntax=docker/dockerfile:1

FROM node:24-slim AS build
WORKDIR /app

# Native addons (better-sqlite3, argon2) are compiled only in this stage.
RUN apt-get update \
  && apt-get install -y --no-install-recommends g++ make python3 \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Keep scripts/ present even on branches where no operational scripts exist yet,
# so the runtime COPY below also picks up scripts such as restore-backup.mjs.
RUN mkdir -p scripts \
  && npm run build \
  && npm prune --omit=dev

FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
  PORT=3000 \
  HOST=0.0.0.0 \
  BODY_SIZE_LIMIT=25M \
  DATA_DIR=/data

RUN groupadd --gid 10001 dims \
  && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin dims \
  && mkdir -p /data/backups /data/media /data/imports \
  && chown -R 10001:10001 /data

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/scripts ./scripts

USER dims
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "build"]
