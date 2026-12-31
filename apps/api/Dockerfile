FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @mantirenfe/database db:generate
RUN pnpm turbo build --filter=@mantirenfe/api

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS runner
ENV NODE_ENV=production
WORKDIR /repo
RUN corepack enable
# Sin privilegios en runtime: el proceso corre como `node`, no root
COPY --from=build --chown=node:node /repo /repo
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
