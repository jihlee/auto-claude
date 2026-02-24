FROM node:22-bookworm-slim

WORKDIR /app

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci --production=false

# Copy source
COPY tsconfig.json tsdown.config.ts ./
COPY src/ src/

# Copy UI
COPY ui/package.json ui/package-lock.json ui/
RUN cd ui && npm ci
COPY ui/ ui/

# Build
RUN npx tsdown && cd ui && npx vite build

# Install Claude Code CLI (user must provide ANTHROPIC_API_KEY)
RUN npm install -g @anthropic-ai/claude-code || true

EXPOSE 18888

ENV NODE_ENV=production

CMD ["node", "dist/cli.js", "start"]
