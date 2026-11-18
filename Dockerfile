# Calicut Bus server. No npm packages needed.
FROM node:22-alpine
RUN apk add --no-cache tzdata
ENV NODE_ENV=production TZ=Asia/Kolkata DATA=/data PORT=8080 TRUST_PROXY=1
WORKDIR /app
COPY --chown=node:node . .
RUN rm -rf dist store android tools/__pycache__ && mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server.js"]
