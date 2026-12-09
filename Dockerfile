# ── Build stage ──────────────────────────────────────────────────────────────
FROM node:24-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Frontend to dist/, server compiled to dist-server/
RUN npm run build

# ── Production stage ──────────────────────────────────────────────────────────
FROM node:24-alpine AS runner

ENV NODE_ENV=production
WORKDIR /app

# su-exec lets the entrypoint drop from root to the node user
RUN apk add --no-cache su-exec

# Runtime dependencies only: the frontend is already bundled, the server compiled
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Data directory (mounted as a volume)
RUN mkdir -p data && chown node:node data

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3001}/health" >/dev/null || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist-server/server/src/index.js"]
