# Dashboard server. Build context: apps/envsync-web, after build, build:oss,
# build:enterprise, or build:hosted. Those are the Bun server. build:cf is the
# Worker bundle and must not be copied into this image.
# Vite bundles every package into dist, so the image needs no node_modules.
FROM oven/bun:1.3.9-alpine

WORKDIR /app

ENV NODE_ENV=production PORT=8080

COPY server.ts ./
COPY src/server/csp.server.ts ./src/server/csp.server.ts
COPY dist/ ./dist/

USER bun

EXPOSE 8080

HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=5 \
	CMD bun -e 'const r = await fetch(`http://127.0.0.1:${process.env.PORT}/healthz`); process.exit(r.ok ? 0 : 1)'

CMD ["bun", "server.ts"]
