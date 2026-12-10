# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
# Outside CI the pnpm store is kept between builds, so a
# lockfile change only downloads the packages that changed.
RUN --mount=type=cache,id=jeeves-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Next's build cache is kept the same way, so a rebuild starts warm.
RUN --mount=type=cache,id=jeeves-next-cache,target=/app/.next/cache \
    pnpm build

FROM node:22-alpine AS app
LABEL org.opencontainers.image.source=https://github.com/HugoBar/jeeves
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S jeeves && adduser -S jeeves -G jeeves
COPY --from=build /app/public ./public
COPY --from=build --chown=jeeves:jeeves /app/.next/standalone ./
COPY --from=build --chown=jeeves:jeeves /app/.next/static ./.next/static
# Applied at start by src/instrumentation.ts.
COPY --from=build /app/drizzle ./drizzle
USER jeeves
EXPOSE 3000
CMD ["node", "server.js"]
