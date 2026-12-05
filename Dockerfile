# =====================================================
# CONTIGO 24/7 — Backend Dockerfile (multi-stage, pnpm)
# =====================================================

# ── Base ──────────────────────────────────────────────
FROM node:22-alpine AS base
RUN apk add --no-cache dumb-init \
    && npm install -g pnpm@11
WORKDIR /app
# pnpm-lock.yaml is optional here so the development target works before the first lockfile exists
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml .npmrc ./
COPY prisma ./prisma/

# ── Development target (hot-reload) ───────────────────
FROM base AS development
ENV NODE_ENV=development
RUN pnpm install
COPY . .
RUN pnpm exec prisma generate
EXPOSE 4000
CMD ["dumb-init", "pnpm", "run", "dev"]

# ── Builder (strict: requires pnpm-lock.yaml) ─────────
FROM base AS builder
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm exec prisma generate
RUN pnpm run build

# ── Production ────────────────────────────────────────
FROM node:22-alpine AS production
RUN apk add --no-cache dumb-init \
    && npm install -g pnpm@11
WORKDIR /app

# Production deps only; the Prisma client is generated here because pnpm keeps it
# inside its virtual store (it cannot be copied from the builder as node_modules/.prisma)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY prisma ./prisma/
RUN pnpm install --prod --frozen-lockfile \
    && pnpm exec prisma generate \
    && pnpm store prune

COPY scripts ./scripts
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-seed ./dist-seed

# Non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 --ingroup nodejs nodejs && \
    chown -R nodejs:nodejs /app
USER nodejs

ENV NODE_ENV=production
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:4000/health', (r) => r.statusCode === 200 ? process.exit(0) : process.exit(1)).on('error', () => process.exit(1))"

CMD ["dumb-init", "node", "dist/server.js"]
