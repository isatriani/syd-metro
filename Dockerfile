FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib lib
COPY public public
RUN mkdir .cache && chown node .cache
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1
CMD ["node", "server.js"]
