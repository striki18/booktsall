FROM node:24.18.0-bookworm-slim AS build
WORKDIR /srv/booktsall
COPY package.json package-lock.json ./
RUN npm ci
COPY next.config.ts postcss.config.mjs proxy.ts tsconfig.json ./
COPY app/ ./app/
COPY lib/ ./lib/
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_ZEVIDT_DIRECT_UPLOAD=0
ENV NEXT_TELEMETRY_DISABLED=1
RUN test -n "$NEXT_PUBLIC_SUPABASE_URL" && test -n "$NEXT_PUBLIC_SUPABASE_ANON_KEY" && test -n "$NEXT_PUBLIC_APP_URL" && \
    SUPABASE_SERVICE_ROLE_KEY=build-only-placeholder npm run build && npm prune --omit=dev

FROM node:24.18.0-bookworm-slim
WORKDIR /srv/booktsall
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY --from=build --chown=node:node /srv/booktsall/package.json /srv/booktsall/next.config.ts ./
COPY --from=build --chown=node:node /srv/booktsall/node_modules ./node_modules/
COPY --from=build --chown=node:node /srv/booktsall/.next ./.next/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/login',{redirect:'manual',signal:AbortSignal.timeout(3500)}).then(r=>{if(r.status!==200)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]
