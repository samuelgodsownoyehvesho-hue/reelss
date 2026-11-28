FROM node:22-alpine

RUN apk add --no-cache ffmpeg

WORKDIR /app

COPY package.json server.mjs remux-core.mjs ./

ENV NODE_ENV=production
ENV PORT=7860

EXPOSE 7860

USER node

CMD ["node", "server.mjs"]
