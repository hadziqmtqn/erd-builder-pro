# Build Stage
# The base is pinned by digest so Dependabot (docker ecosystem) can propose updates (OPS-014).
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build

# Build args for Vite env vars (required)
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_API_URL=""
ARG VITE_ENABLE_GUEST_MODE="false"

WORKDIR /app

# Copy package files
COPY package*.json ./

# postinstall runs prisma generate, which needs prisma.config.ts (copied later), so skip install scripts for now
RUN npm ci --ignore-scripts

# Compile better-sqlite3 from source for this image's Node ABI. The C++ toolchain exists only in this
# stage: the production stage takes the compiled module instead of building it again.
RUN apk add --no-cache g++ make python3 \
    && npm_config_build_from_source=true npm rebuild better-sqlite3

# Copy Prisma files (needed for client generation)
COPY prisma.config.ts ./
COPY prisma/ ./prisma/

# Generate every runtime-specific Prisma client. The server selects one from
# @erdbpro based on its database URL before it can run a migration.
RUN DB_VARIANT=pg npx prisma generate \
    && DB_VARIANT=sqlite npx prisma generate \
    && DB_VARIANT=supabase npx prisma generate

# Copy all remaining source files
COPY . .

# Build the frontend (Vite)
RUN npm run build

# Production Stage
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

RUN node -e 'const [a,b,c]=process.versions.node.split(".").map(Number); if (a*1e6+b*1e3+c < 26012001) { console.error("Node 26.12.1+ is required (SEC-001)."); process.exit(1); }'

ARG APP_VERSION=unknown

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install the locked production dependencies without running postinstall.
# prisma CLI is needed at runtime for client regeneration + db push
# better-sqlite3: native addon required by @prisma/adapter-better-sqlite3 for SQLite mode
# --ignore-scripts: nothing is compiled in this image; better-sqlite3 is swapped for the build stage's copy below
# --fetch-timeout=300000 handles slow/distanced npm registries
# postgresql-client provides psql to probe PostgreSQL databases; no compiler is installed here.
# apk upgrade picks up Alpine security fixes released after the pinned base. It follows
# ARG APP_VERSION, so the GHA layer cache reruns it on every release (OPS-014).
RUN apk upgrade --no-cache \
    && apk add --no-cache postgresql-client \
    && npm ci --omit=dev --ignore-scripts --fetch-timeout=300000

# npm 11 and 12 bundle tar 7.5.x, which has 22 High advisories fixed only in tar 8 (OPS-014).
# Replace npm's copy with tar 8. tar 8 changed the API npm uses for pack and install, so
# `npm install` and `npm pack` no longer work inside this image; `npm start`, `npm run` and
# `npx` with the locally installed prisma/tsx do not use tar and keep working.
RUN cd /tmp \
    && npm pack tar@8.1.9 --silent --fetch-timeout=300000 \
    && rm -rf /usr/local/lib/node_modules/npm/node_modules/tar \
    && mkdir /usr/local/lib/node_modules/npm/node_modules/tar \
    && tar -xzf tar-8.1.9.tgz -C /usr/local/lib/node_modules/npm/node_modules/tar --strip-components=1 \
    && rm -rf tar-8.1.9.tgz /root/.npm

# Swap in the better-sqlite3 module compiled in the build stage
COPY --from=build /app/node_modules/better-sqlite3/ node_modules/better-sqlite3/

# Copy pre-generated Prisma client from build stage (fallback for Supabase)
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@erdbpro ./node_modules/@erdbpro
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./

# Copy dist from build stage (Vite output)
COPY --from=build /app/dist ./dist

# Copy server files
COPY --from=build /app/server ./server
COPY --from=build /app/scripts/reset-password.ts ./scripts/reset-password.ts
# A Restore of an older SQLite backup creates the tables and indexes added since from this file (BUG-213)
COPY --from=build /app/scripts/schema.sql ./scripts/schema.sql
# Copy shared types (used by server indirectly via type resolution)
COPY --from=build /app/shared ./shared
# The server imports parsers and diagram helpers from src/ at runtime (MCP changes, schema check/diff); tsx loads them from source
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig.json ./

# Copy entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Environment variables
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV APP_VERSION=${APP_VERSION}
# Declare the install mode: /.dockerenv is missing in Kiri, Podman and Kubernetes. With SQLite this
# keeps password login and the first-run administrator setup instead of the Desktop app's auto-login.
ENV ERD_INSTALL_MODE=docker

# Expose port
EXPOSE 3000

# Health check for Coolify / orchestrators
# Server starts in background early (~5s), so start-period can be short
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3000/api/health || exit 1

# Entrypoint detects database mode and runs migration before starting
ENTRYPOINT ["docker-entrypoint.sh"]

# Start the application using tsx as defined in package.json "start" script
CMD ["npm", "start"]
