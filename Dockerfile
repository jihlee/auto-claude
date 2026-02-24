FROM oven/bun:1 AS base

WORKDIR /app

# Install dependencies
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy source
COPY tsconfig.json tsdown.config.ts ./
COPY src/ src/

# Copy UI
COPY ui/package.json ui/bun.lock ui/
RUN cd ui && bun install --frozen-lockfile
COPY ui/ ui/

# Build
RUN bunx tsdown && cd ui && bunx vite build

# Fix UI path: bundled dist/cli.js resolves ../../ui/dist -> /ui/dist
# Original source at src/gateway/ needs ../../ui/dist, but bundle is at dist/cli.js
RUN ln -s /app/ui /ui

# Install Claude Code CLI (user must provide ANTHROPIC_API_KEY)
RUN bun install -g @anthropic-ai/claude-code || true

EXPOSE 18888

ENV NODE_ENV=production

CMD ["bun", "run", "dist/cli.js", "start"]
