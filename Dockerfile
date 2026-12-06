# Voice Proxy Tester — React + Tailwind (DonkeyWork design system).
# Build/push:
#   docker build -t 192.168.0.140:5555/voiceproxy-tester/web:latest . && \
#     docker push 192.168.0.140:5555/voiceproxy-tester/web:latest
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY index.html vite.config.ts tsconfig.json tailwind.config.ts postcss.config.js ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
