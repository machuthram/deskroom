# Deskroom in a container. The desktop shows the folders you mount under /data; the terminal is a shell inside the container.
FROM node:24-alpine
RUN apk add --no-cache python3 bash
WORKDIR /app
COPY server.js pty.py ./
COPY public ./public
# the password made on first start is kept in /config (a volume), so it survives updates
RUN mkdir -p /config /data && chmod 1777 /config /data  # any --user can keep its password here
ENV HOST=0.0.0.0 PORT=8080 HOME=/config DESKROOM_DRIVES=C:Files:/data
USER node
VOLUME ["/config"]
EXPOSE 8080
# healthy = Deskroom answers; any reply below 500 counts (a 403 for an address not on DESKROOM_ALLOW is an answer too)
HEALTHCHECK --interval=1m --timeout=5s CMD ["node", "-e", "require('http').get('http://127.0.0.1:' + process.env.PORT + '/login.html', r => process.exit(r.statusCode < 500 ? 0 : 1)).on('error', () => process.exit(1))"]
CMD ["node", "server.js"]
