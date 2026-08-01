FROM golang:1.24-alpine AS build

WORKDIR /src
COPY wopi-demo-go/go.mod ./
COPY wopi-demo-go/*.go ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/wopi-demo-go .

FROM alpine:3.22

RUN apk add --no-cache ca-certificates \
    && addgroup -S -g 10001 app \
    && adduser -S -D -H -u 10001 -G app app \
    && mkdir -p /app/public /app/samples /docs \
    && chown -R app:app /app /docs

WORKDIR /app
COPY --from=build /out/wopi-demo-go /usr/local/bin/wopi-demo-go
COPY --chown=app:app wopi-demo-go/public/ ./public/
COPY --chown=app:app wopi-demo-go/samples/ ./samples/

USER app
ENV PORT=3200 \
    WOPI_PUBLIC_DIR=/app/public \
    WOPI_SAMPLES_DIR=/app/samples \
    WOPI_DOCS_DIR=/docs
EXPOSE 3200

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
    CMD wget -q -O /dev/null http://127.0.0.1:3200/health || exit 1

ENTRYPOINT ["/usr/local/bin/wopi-demo-go"]
