FROM node:24-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production
ENV BRIDGE_CONFIG=/app/config.yaml

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY public ./public

VOLUME ["/app/data", "/app/config"]
EXPOSE 5540/udp
EXPOSE 8080/tcp

CMD ["node", "dist/run.js"]
