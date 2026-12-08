# Production image for Cloud Run. Built by Cloud Build from cloudbuild.yaml (see scripts/deploy.sh).
# APP_URL is baked into the build (link-preview metadata) and must be the public origin.

FROM node:22-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG APP_URL
RUN test -n "$APP_URL" || (echo "APP_URL build arg is required" >&2; exit 1)
ENV APP_URL=$APP_URL
RUN npm run build \
  && npm prune --omit=dev \
  # The build cache and the musl compiler binary aren't needed to serve; they'd only add size.
  && rm -rf .next/cache node_modules/@next/swc-*-musl

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/package.json /app/next.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/certs ./certs
# opengraph-image and apple-icon render on request and read these fonts from the working directory.
COPY --from=build /app/src/app/_og ./src/app/_og
USER node
# Run next directly (not through npm) so Cloud Run's SIGTERM reaches it. It listens on $PORT.
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0"]
