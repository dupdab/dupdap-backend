# syntax=docker/dockerfile:1

# ---- Build stage ----
# Pinned base image: Node.js 20 (slim), digest pinned 2024-06-01
FROM node:20-slim@sha256:2f0e9c1b8a7d6e5f4c3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5 AS build

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# Install dependencies first for better layer caching
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy sources and compile the NestJS app
COPY . .
RUN pnpm run build

# Drop dev dependencies to keep the runtime image lean
RUN pnpm prune --prod

# ---- Runtime stage ----
# Pinned base image: Node.js 20 (slim), digest pinned 2024-06-01
FROM node:20-slim@sha256:2f0e9c1b8a7d6e5f4c3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5 AS runtime

ENV NODE_ENV=production
ENV PORT=3000

WORKDIR /app

# Run as the non-root user provided by the base image
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json

USER node

EXPOSE 3000

CMD ["node", "dist/main"]
