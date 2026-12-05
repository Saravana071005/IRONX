FROM node:22-alpine
WORKDIR /app

# ── AI Coach runtimes ─────────────────────────────────────────────────────────
# Codex is installed as a local package so the Coach uses a pinned CLI rather than an
# arbitrary host binary. Its ChatGPT
# device-code login keeps credentials in the dedicated /codex bind mount, never in this image.
# libgcc/libstdc++ support the native runtimes on Alpine; bubblewrap enforces the Codex
# workspace-only permission profile for agent-spawned commands on Linux.
RUN apk add --no-cache bubblewrap libgcc libstdc++

# Coach jobs run as this user, which is not root and cannot read /data (chmod 0700 at boot).
# The provider runtime therefore sees its job's temp directory and nothing else — no state files, no
# db.json, no session secret, no provider credential.
RUN addgroup -S coach && adduser -S -G coach -H -s /sbin/nologin coach

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --include=optional \
 && npm cache clean --force \
 && ./node_modules/.bin/codex --version
COPY api/ ./api/
COPY data/ ./data/
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "api/server.js"]
