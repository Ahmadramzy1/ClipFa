FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node . .
ENV PORT=4317 HOST=0.0.0.0 DATA_DIR=/app/data
USER node
VOLUME ["/app/data"]
EXPOSE 4317
CMD ["node","server.mjs"]
