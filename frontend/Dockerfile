FROM node:24-bookworm-slim AS build

ENV NEXT_TELEMETRY_DISABLED=1

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build \
    && npm prune --omit=dev \
    && rm -rf .next/cache \
    && mkdir -p public /runtime \
    && cp -a package.json node_modules .next public /runtime/ \
    && (cp next.config.* /runtime/ 2>/dev/null || true)

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000

WORKDIR /app

# Solo lo necesario para `next start` (sin código fuente ni archivos locales).
# TODO: cuando exista next.config, pasar a `output: "standalone"` y copiar
# solo .next/standalone, .next/static y public.
COPY --from=build /runtime ./

USER node

EXPOSE 3000

CMD ["node", "node_modules/next/dist/bin/next", "start"]
