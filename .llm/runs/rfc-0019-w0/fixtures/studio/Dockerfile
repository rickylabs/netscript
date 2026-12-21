# Supply a digest-pinned Ubuntu runner with the engine/server and CLI (see research.md).
ARG RUNNER
FROM ${RUNNER}
USER root
ARG ENGINE
ENV ENGINE=${ENGINE} PLAYWRIGHT_BROWSERS_PATH=/opt/chromium
WORKDIR /w0
COPY package*.json ./
RUN command -v strace && command -v openssl && command -v node && command -v npm && \
    case "$ENGINE" in \
      postgres) command -v pgweb && command -v pg_ctl && command -v psql ;; \
      mysql) command -v mysqld && command -v mysql ;; \
      mssql) test -x /opt/mssql/bin/sqlservr && command -v sqlcmd ;; \
      sqlite) command -v sqlite3 ;; *) exit 1 ;; esac && \
    npm ci --no-audit --no-fund && \
    test -r node_modules/drizzle-kit/bin.js && \
    ./node_modules/.bin/playwright install --with-deps chromium
COPY *.mjs *.sql boot.sh ./
ENTRYPOINT ["bash","boot.sh"]
