# Supply a digest-pinned Ubuntu runner with the engine/server and CLI (see research.md).
ARG RUNNER
FROM ${RUNNER}
USER root
ARG ENGINE
ENV ENGINE=${ENGINE} PLAYWRIGHT_BROWSERS_PATH=/opt/chromium
WORKDIR /w0
COPY . .
RUN command -v strace && command -v node && command -v npm && \
    case "$ENGINE" in \
      postgres) command -v pgweb && command -v pg_ctl && command -v psql ;; \
      mysql) command -v mysqld && command -v mysql ;; \
      mssql) test -x /opt/mssql/bin/sqlservr && command -v sqlcmd ;; \
      sqlite) command -v sqlite3 ;; *) exit 1 ;; esac && \
    npm install --no-audit --no-fund --save-exact playwright@1.63.0 drizzle-kit@1.0.0-rc.6 \
      drizzle-orm@1.0.0-rc.6 pg@8.23.1 mysql2@3.24.6 mssql@12.8.4 better-sqlite3@12.4.1 && \
    ./node_modules/.bin/playwright install --with-deps chromium && \
    test -d /opt/studio && test -s /opt/studio/index.html
ENTRYPOINT ["bash","boot.sh"]
