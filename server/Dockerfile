# The game server. Build context is this folder (server/).
FROM oven/bun:1

WORKDIR /app

# Dependencies first, so they are cached until package.json or the lockfile changes.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src

ENV NODE_ENV=production
# The host sets PORT; 8787 is the default the server falls back to.
EXPOSE 8787

# One instance only: the live game lives in this process's memory.
CMD ["bun", "src/index.ts"]
