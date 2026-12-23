FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tesseract-ocr tesseract-ocr-eng poppler-utils && rm -rf /var/lib/apt/lists/* && npm install -g bun@1
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bunx prisma generate && bun run build
ENV NODE_ENV=production DATABASE_URL=file:/data/jidout.db DATA_DIR=/data HOSTNAME=0.0.0.0 PORT=3000
EXPOSE 3000
# applies new tables; refuses rather than dropping data
CMD ["sh", "-c", "bunx prisma db push --skip-generate && exec node .next/standalone/server.js"]
