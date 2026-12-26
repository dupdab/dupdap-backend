# syntax=docker/dockerfile:1

# ---- Build stage ----
# Pinned base image: Node.js 20 (slim), digest pinned 2024-06-01
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build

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
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime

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
