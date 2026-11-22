# ---- build stage: compile native deps (better-sqlite3) ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

# ---- runtime stage ----
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY . .
RUN mkdir -p data backups && chown -R node:node /app
USER node
VOLUME ["/app/data", "/app/backups"]
HEALTHCHECK --interval=60s --timeout=5s --retries=3 CMD node -e "process.exit(require('fs').existsSync('/app/data/bot.sqlite')?0:1)"
CMD ["node", "src/index.js"]
