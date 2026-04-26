# stage 1 — build
FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
# copy Prisma schema before npm ci so @prisma/client postinstall can generate the engine
COPY src/prisma/schema.prisma ./src/prisma/schema.prisma
RUN npm ci

COPY nx.json tsconfig*.json ./
COPY project.json ./
COPY src ./src

RUN npx nx build --configuration=production

# stage 2 — runtime
FROM node:20-alpine
ENV HOST=0.0.0.0
WORKDIR /app

RUN apk add --no-cache openssl

RUN addgroup --system api && adduser --system -G api api

COPY --from=builder /app/dist/api ./api
RUN npm --prefix api --omit=dev -f install

# copy the Prisma generated engine from the builder — without this the app crashes at startup
COPY --from=builder /app/node_modules/.prisma ./api/node_modules/.prisma

RUN chown -R api:api .
USER api

CMD ["node", "api"]