# План-табель WFM · сервер ЛВС — образ из репозитория (R-13; контур 3.31+)
# В контексте репозитория зависимости ставятся npm ci (multi-stage); для изолированной
# ЛВС без npm используйте WFM-3.35-LAN-pack/Dockerfile с вендорными node_modules.
# Данные (канон, SQLite, бэкапы, журнал, сигналы, чат) — в /app/data через том.
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:20-alpine
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
# текущая финальная сборка + зеркало (обновлять glob при смене версии)
COPY План-табель-WFM-3.69.html План-табель-WFM-3.69-offline.html app.html ./
ENV PT_PORT=8787 \
    PT_DATA=/app/data \
    PT_CANON=/app/data/canon.json \
    PT_HIST_DIR=/app/data/hist \
    PT_AUDIT=/app/data/audit.jsonl \
    PT_SIG_FILE=/app/data/sigs.json \
    PT_CHAT_FILE=/app/data/chat.json \
    PT_BACKUP_DIR=/app/data/backups
# PT_DB=/app/data/canon.db и PT_CANON_KEY задаются через compose/.env;
# OCR-ассеты для серверного распознавания — том/копия server/ocr (см. LAN-пак)
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 8787
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PT_PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server/sync-server.mjs"]
