# Build dari ROOT repo (butuh src/shared):  docker build -f server/Dockerfile -t shellport-sync .
FROM node:24-slim AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY src/shared /app/src/shared
COPY server/ ./
RUN npm run build
# Semua dependensi sudah di-bundle kecuali modul native argon2.
RUN mkdir /runtime && cd /runtime && npm init -y >/dev/null \
  && npm install --omit=dev --no-audit --no-fund "argon2@$(node -p "require('/app/server/node_modules/argon2/package.json').version")"

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /runtime/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/server/drizzle ./drizzle
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/server.mjs"]
