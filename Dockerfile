FROM node:26.15.0-alpine3.25 AS client
WORKDIR /build/client
RUN npm install -g pnpm@12.29.0
COPY client/package.json client/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY client/index.html client/tsconfig*.json client/vite.config.ts ./
COPY client/public ./public
COPY client/src ./src
RUN pnpm build

FROM golang:1.27.5-alpine3.25 AS backend
ARG APP_VERSION=2.2.0
ARG APP_COMMIT=dev
WORKDIR /build/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/cmd ./cmd
COPY backend/internal ./internal
COPY backend/serverapp ./serverapp
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X sky-ledger/internal/platform/buildinfo.Version=${APP_VERSION} -X sky-ledger/internal/platform/buildinfo.Commit=${APP_COMMIT}" -o /build/server ./cmd/server \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /build/migrate-db ./cmd/migrate-db

FROM alpine:3.25.0
ARG APP_VERSION=2.2.0
ARG APP_COMMIT=dev
LABEL org.opencontainers.image.title="sky账本" \
      org.opencontainers.image.source="https://github.com/sky121666/sky-ledger" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${APP_COMMIT}"
RUN apk add --no-cache ca-certificates tzdata su-exec \
    && addgroup -g 10001 ledger && adduser -D -H -u 10001 -G ledger ledger
WORKDIR /app
COPY --from=client /build/client/dist /app/web
COPY --from=backend /build/server /app/server
COPY --from=backend /build/migrate-db /app/migrate-db
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENV LEDGER_PORT=8080 LEDGER_DB_DRIVER=sqlite LEDGER_DB_PATH=/data/ledger.db LEDGER_WEB_DIST=/app/web TZ=Asia/Shanghai
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD if [ -n "${LEDGER_TLS_CERT_FILE:-}" ] && [ -n "${LEDGER_TLS_KEY_FILE:-}" ]; then wget -Y off --no-check-certificate -q -O /dev/null "https://127.0.0.1:${LEDGER_PORT}/api/v1/health"; else wget -Y off -q -O /dev/null "http://127.0.0.1:${LEDGER_PORT}/api/v1/health"; fi || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["/app/server"]
