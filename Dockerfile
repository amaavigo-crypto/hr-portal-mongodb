FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# Vite bakes this into the browser code, so it is needed at build time (staging test login only).
ARG VITE_STAGING_FIREBASE_CONFIG=""
ENV VITE_STAGING_FIREBASE_CONFIG=$VITE_STAGING_FIREBASE_CONFIG
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
# Read from the working folder at runtime (api/_lib/firebaseAdmin.ts).
COPY firebase-applet-config.json ./
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 3000
# Same .env parsing as the PM2 setup; the file is mounted at runtime, never built into the image.
CMD ["node", "--env-file=.env", "dist/server.cjs"]
