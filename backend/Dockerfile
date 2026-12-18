FROM node:24-alpine

WORKDIR /app
RUN apk add --no-cache ffmpeg

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

EXPOSE 3000

CMD ["npm", "run", "dev"]
