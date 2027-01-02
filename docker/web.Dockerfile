# Dashboard server. Build context: apps/envsync-web, after build, build:oss,
# build:enterprise, or build:hosted. Those write dist/ and
# dist/standalone/server.js (`bun build server.ts --target=bun`). build:cf is
# the Worker bundle and must not be copied into this image.
# The standalone entry inlines the dashboard headers, CSP, and telemetry
# helpers. The image has no node_modules and does not resolve TypeScript at
# startup. Vite's server bundle stays at dist/server/server.js.
FROM oven/bun:1.3.9-alpine

WORKDIR /app

ENV NODE_ENV=production PORT=8080

COPY dist/standalone/server.js ./server.js
COPY dist/ ./dist/

USER bun

EXPOSE 8080

HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=5 \
	CMD bun -e 'const r = await fetch(`http://127.0.0.1:${process.env.PORT}/healthz`); process.exit(r.ok ? 0 : 1)'

CMD ["bun", "server.js"]
