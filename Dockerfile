# Static single-page tester UI for the Realtime Voice Gateway.
# Build/push:
#   docker build -t 192.168.0.140:5555/voiceproxy-tester/web:latest \
#     -f Dockerfile . && docker push 192.168.0.140:5555/voiceproxy-tester/web:latest
# (run from this directory; the page itself is web/index.html)
FROM nginx:alpine
COPY web/index.html /usr/share/nginx/html/index.html
