FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV BEADS_ROOT=/data/workspace
COPY package.json package-lock.json ./
RUN npm ci
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/server ./src/server
COPY --from=build /app/src/lib ./src/lib
COPY --from=build /app/vite.config.ts ./vite.config.ts
EXPOSE 4173
CMD ["npm", "run", "serve", "--", "--port", "4173"]
