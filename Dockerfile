# EdgeWARN Website: Next.js standalone server.
# Debian (glibc), not Alpine: @napi-rs/canvas and sharp are native, and their glibc builds are the tested path.

# --- deps: install exactly what the lockfile names --------------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# --- build: NEXT_PUBLIC_* values are fixed into the client bundle here, so they are build args ------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_SITE_OPERATOR
ARG NEXT_PUBLIC_SITE_CONTACT_EMAIL
ARG NEXT_PUBLIC_EDGEWARN_API_URL
ARG NEXT_PUBLIC_UMAMI_WEBSITE_ID
ARG NEXT_PUBLIC_UMAMI_ENABLED
ARG NEXT_PUBLIC_RAIN_BG_ANIMATION
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# --- runtime: only the standalone server, its static files and public/ ------------------------------------------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# The daily card's post log (DAILY_HISTORY_FILE defaults to data/daily-history.json). Mount a volume here;
# the directory is created owned by node so a new named volume inherits that owner.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
