FROM node:24-alpine

WORKDIR /app

RUN corepack enable pnpm

COPY server/package.json server/pnpm-lock.yaml ./server/
RUN pnpm --dir server install --frozen-lockfile --prod

COPY server ./server
COPY src/contracts ./src/contracts
COPY src/constants ./src/constants
COPY src/features ./src/features
COPY src/utils ./src/utils
COPY src/services/backend/errors.ts ./src/services/backend/errors.ts
COPY supabase/functions/telegram-webhook ./supabase/functions/telegram-webhook
COPY supabase/functions/delete-account ./supabase/functions/delete-account

# PXXL injects $PORT at runtime; server/src/index.ts binds 0.0.0.0:$PORT.
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

EXPOSE 3000

CMD ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--experimental-strip-types", "server/src/index.ts"]
