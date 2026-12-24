FROM node:24-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM node:24-alpine
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
# Keyword-only index at image build time (no key available here). Run
# `npm run rag:ingest` with GEMINI_API_KEY and commit index.json for dense vectors.
RUN [ -f data/rag/index.json ] || node scripts/ingest-rag.js --no-embed
COPY --from=client-build /app/client/dist /app/client/dist

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

CMD ["node", "src/index.js"]
