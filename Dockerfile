# Three stages: build the app, pick only the packages the server really loads, then assemble a small runtime image.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# Vite bakes this into the browser code, so it is needed at build time (staging test login only).
ARG VITE_STAGING_FIREBASE_CONFIG=""
ENV VITE_STAGING_FIREBASE_CONFIG=$VITE_STAGING_FIREBASE_CONFIG
COPY . .
# Browser files + one server file with almost every library built in (see scripts/docker-runtime-deps.mjs).
RUN npm run build:docker

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/docker-runtime-deps.mjs ./scripts/
# Install production packages with the exact versions from package-lock.json, then remove the ones that are built in.
RUN npm ci --omit=dev --no-audit --no-fund \
    && node scripts/docker-runtime-deps.mjs \
    && npm cache clean --force

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Read from the working folder at runtime (api/_lib/firebaseAdmin.ts).
COPY firebase-applet-config.json ./
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 3000
# Checks the app answers. Docker marks the container "unhealthy" instead of a false "Up" if it hangs.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Same .env parsing as the PM2 setup; the file is mounted at runtime, never built into the image.
CMD ["node", "--env-file=.env", "dist/server.cjs"]