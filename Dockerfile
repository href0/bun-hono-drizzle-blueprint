# Two images from one build (deployment guide: docs/deployment.md):
#   docker build -t app .                    # runner: the API only, production dependencies
#   docker build --target tools -t app-tools .  # one-off jobs: db:migrate, seed:admin, auth:purge-tokens
#
# Dependencies are installed with --ignore-scripts: the root `prepare` script runs husky, a
# devDependency that is absent from a production install (and there is no .git in the image).

# -------------------------------------------------------------------
# Stage 1: Base Image
# -------------------------------------------------------------------
FROM oven/bun:1.5.0-alpine AS base
WORKDIR /app
# files:start
# The folder for FILES_STORAGE=disk, in both images: a new volume mounted here takes over its owner,
# the user the server and the jobs run as.
RUN mkdir -p /data/files && chown bun:bun /data/files
# files:end

# -------------------------------------------------------------------
# Stage 2: Install Production Dependencies
# -------------------------------------------------------------------
FROM base AS dependencies
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# -------------------------------------------------------------------
# Stage 3: Tools (migrations, seeding, maintenance) — all dependencies, scripts, drizzle config
# -------------------------------------------------------------------
FROM base AS tools
ENV TZ=UTC
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY tsconfig.json drizzle.config.ts ./
COPY src ./src
COPY drizzle ./drizzle
COPY scripts ./scripts
USER bun
CMD ["bun", "run", "db:migrate"]

# -------------------------------------------------------------------
# Stage 4: Production Runtime (default target)
# -------------------------------------------------------------------
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV TZ=UTC
ENV PORT=3000

# Security: Run container as non-root user 'bun'
USER bun

# Copy installed production dependencies and source files
COPY --chown=bun:bun --from=dependencies /app/node_modules ./node_modules
COPY --chown=bun:bun package.json bun.lock tsconfig.json ./
COPY --chown=bun:bun src ./src
COPY --chown=bun:bun drizzle ./drizzle

# Expose HTTP port
EXPOSE 3000

# Health check using Bun fetch against the liveness probe; PORT and API_BASE_PATH are read at run
# time, so a container started with other values stays healthy without editing this file.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD bun -e "fetch('http://localhost:' + (process.env.PORT || '3000') + (process.env.API_BASE_PATH || '/api') + '/health/liveness').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"

# Start application server
CMD ["bun", "run", "start"]
